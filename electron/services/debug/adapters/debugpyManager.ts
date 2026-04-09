/**
 * debugpy Manager
 * Downloads and manages the debugpy debug adapter for Python debugging.
 * Installs debugpy into a self-contained directory under userData so it works
 * without requiring the user to `pip install debugpy` globally.
 */
import * as path from 'path'
import * as fs from 'fs'
import * as https from 'https'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { app } from 'electron'

const execFileAsync = promisify(execFile)

const DEBUGPY_VERSION = '1.8.14'
const DEBUGPY_PYPI_URL = `https://pypi.org/pypi/debugpy/${DEBUGPY_VERSION}/json`

/**
 * Get the base directory where debugpy is stored
 */
function getDebugpyBaseDir(): string {
  return path.join(app.getPath('userData'), 'debug-adapters', 'debugpy')
}

/**
 * Get the directory where debugpy is installed (pip --target)
 */
function getDebugpyInstallDir(): string {
  return path.join(getDebugpyBaseDir(), DEBUGPY_VERSION)
}

/**
 * Find a usable Python interpreter on the system.
 * Tries python3 first, then python. Returns null if neither is found.
 */
async function findSystemPython(): Promise<string | null> {
  const candidates = process.platform === 'win32'
    ? ['python', 'python3', 'py']
    : ['python3', 'python']

  for (const cmd of candidates) {
    try {
      const { stdout } = await execFileAsync(cmd, ['--version'])
      // Ensure it's Python 3.x
      if (stdout.trim().startsWith('Python 3')) {
        return cmd
      }
    } catch {
      // Not available
    }
  }
  return null
}

/**
 * Check if debugpy is already installed in our managed directory
 */
async function isDebugpyInstalled(): Promise<boolean> {
  const installDir = getDebugpyInstallDir()
  const markerPath = path.join(installDir, 'debugpy', '__init__.py')
  try {
    await fs.promises.access(markerPath, fs.constants.R_OK)
    return true
  } catch {
    return false
  }
}

export interface DebugpyDownloadProgress {
  phase: 'checking' | 'downloading' | 'installing' | 'verifying' | 'ready' | 'error'
  message: string
}

/**
 * Ensure debugpy is available. Downloads and installs via pip if necessary.
 *
 * Resolution order:
 * 1. Check our managed install directory
 * 2. Download from PyPI using pip --target
 *
 * @param onProgress Optional callback for progress updates
 * @returns Object with the python command and PYTHONPATH to prepend
 */
export async function ensureDebugpy(
  onProgress?: (progress: DebugpyDownloadProgress) => void
): Promise<{ pythonPath: string; debugpyPath: string }> {
  const installDir = getDebugpyInstallDir()

  // 1. Already installed in our managed directory?
  if (await isDebugpyInstalled()) {
    const python = await findSystemPython()
    if (python) {
      return { pythonPath: python, debugpyPath: installDir }
    }
  }

  onProgress?.({ phase: 'checking', message: 'Looking for Python...' })

  const python = await findSystemPython()
  if (!python) {
    const err: DebugpyDownloadProgress = {
      phase: 'error',
      message: 'Python 3 not found. Please install Python 3 to use the Python debugger.'
    }
    onProgress?.(err)
    throw new Error(err.message)
  }

  // Check if debugpy is already importable system-wide
  try {
    const { stdout } = await execFileAsync(python, ['-c', 'import debugpy; print(debugpy.__version__)'])
    const version = stdout.trim()
    console.log(`[debugpy] System debugpy found: v${version}`)
    onProgress?.({ phase: 'ready', message: `Using system debugpy v${version}` })
    // Return empty debugpyPath — system-wide import works without PYTHONPATH manipulation
    return { pythonPath: python, debugpyPath: '' }
  } catch {
    // Not installed system-wide — proceed to download
  }

  // 2. Install via pip --target
  onProgress?.({ phase: 'downloading', message: `Installing debugpy ${DEBUGPY_VERSION}...` })
  console.log(`[debugpy] Installing v${DEBUGPY_VERSION} to ${installDir}`)

  await fs.promises.mkdir(installDir, { recursive: true })

  try {
    await execFileAsync(python, [
      '-m', 'pip', 'install',
      '--target', installDir,
      '--no-deps',
      '--upgrade',
      `debugpy==${DEBUGPY_VERSION}`
    ], { timeout: 120_000 })
  } catch (pipError) {
    // pip might not be available, try downloading the wheel manually
    onProgress?.({ phase: 'downloading', message: 'pip not available, downloading wheel from PyPI...' })
    try {
      await downloadDebugpyWheel(installDir, onProgress)
    } catch (wheelError) {
      const err: DebugpyDownloadProgress = {
        phase: 'error',
        message: `Failed to install debugpy: ${(wheelError as Error).message}`
      }
      onProgress?.(err)
      throw new Error(err.message)
    }
  }

  // 3. Verify
  onProgress?.({ phase: 'verifying', message: 'Verifying debugpy installation...' })

  try {
    await execFileAsync(python, ['-c', 'import debugpy'], {
      env: { ...process.env, PYTHONPATH: installDir }
    })
  } catch {
    // Clean up failed install
    await fs.promises.rm(installDir, { recursive: true, force: true }).catch(() => {})
    const err: DebugpyDownloadProgress = {
      phase: 'error',
      message: 'debugpy installation verification failed'
    }
    onProgress?.(err)
    throw new Error(err.message)
  }

  onProgress?.({ phase: 'ready', message: `debugpy ${DEBUGPY_VERSION} ready` })
  console.log('[debugpy] Installation complete')

  return { pythonPath: python, debugpyPath: installDir }
}

/**
 * Download the debugpy wheel from PyPI and extract it manually.
 * Fallback when pip is not available.
 */
async function downloadDebugpyWheel(
  installDir: string,
  onProgress?: (progress: DebugpyDownloadProgress) => void
): Promise<void> {
  // Fetch package metadata from PyPI JSON API
  const metadata = await fetchJson(DEBUGPY_PYPI_URL)

  // Find a platform-independent wheel (or source dist)
  const urls = (metadata as { urls?: Array<{ packagetype: string; filename: string; url: string }> }).urls ?? []
  const wheel = urls.find(u =>
    u.packagetype === 'bdist_wheel' &&
    u.filename.includes('py3-none-any')
  )

  if (!wheel) {
    throw new Error('No compatible debugpy wheel found on PyPI')
  }

  onProgress?.({ phase: 'downloading', message: `Downloading ${wheel.filename}...` })

  const wheelPath = path.join(installDir, wheel.filename)
  await downloadFile(wheel.url, wheelPath)

  // Extract wheel (it's a zip file)
  onProgress?.({ phase: 'installing', message: 'Extracting debugpy...' })

  const AdmZip = require('adm-zip')
  const zip = new AdmZip(wheelPath)
  zip.extractAllTo(installDir, true)

  // Clean up wheel file
  await fs.promises.unlink(wheelPath).catch(() => {})
}

/**
 * Fetch JSON from a URL, following redirects
 */
function fetchJson(url: string, maxRedirects = 5): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) return reject(new Error('Too many redirects'))

    https.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        return fetchJson(res.headers.location, maxRedirects - 1).then(resolve, reject)
      }
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error(`HTTP ${res.statusCode}`))
      }

      let data = ''
      res.on('data', (chunk: Buffer) => { data += chunk.toString() })
      res.on('end', () => {
        try {
          resolve(JSON.parse(data))
        } catch (e) {
          reject(e)
        }
      })
    }).on('error', reject)
  })
}

/**
 * Download a file, following redirects
 */
function downloadFile(url: string, dest: string, maxRedirects = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) return reject(new Error('Too many redirects'))

    https.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        return downloadFile(res.headers.location, dest, maxRedirects - 1).then(resolve, reject)
      }
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error(`Download failed: HTTP ${res.statusCode}`))
      }

      const file = fs.createWriteStream(dest)
      res.pipe(file)
      file.on('finish', () => file.close(() => resolve()))
      file.on('error', (err) => {
        fs.unlink(dest, () => {})
        reject(err)
      })
    }).on('error', reject)
  })
}

/**
 * Get the installed debugpy version, or null if not installed
 */
export async function getDebugpyVersion(): Promise<string | null> {
  if (await isDebugpyInstalled()) {
    return DEBUGPY_VERSION
  }
  // Check system installation
  const python = await findSystemPython()
  if (python) {
    try {
      const { stdout } = await execFileAsync(python, ['-c', 'import debugpy; print(debugpy.__version__)'])
      return stdout.trim()
    } catch {
      // Not installed
    }
  }
  return null
}

/**
 * Remove the managed debugpy installation
 */
export async function removeDebugpy(): Promise<void> {
  const baseDir = getDebugpyBaseDir()
  await fs.promises.rm(baseDir, { recursive: true, force: true })
  console.log('[debugpy] Removed managed installation')
}
