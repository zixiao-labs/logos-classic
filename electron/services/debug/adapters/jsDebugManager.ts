/**
 * js-debug DAP Server Manager
 * Downloads and launches the standalone js-debug DAP server from
 * microsoft/vscode-js-debug GitHub releases for Node.js debugging.
 */
import * as path from 'path'
import * as fs from 'fs'
import * as net from 'net'
import * as https from 'https'
import { ChildProcess, spawn, execFile } from 'child_process'
import { app } from 'electron'

const JS_DEBUG_VERSION = 'v1.105.0'
const JS_DEBUG_TARBALL_URL = `https://github.com/microsoft/vscode-js-debug/releases/download/${JS_DEBUG_VERSION}/js-debug-dap-${JS_DEBUG_VERSION}.tar.gz`

/**
 * Get the base directory where js-debug is stored
 */
function getJsDebugBaseDir(): string {
  return path.join(app.getPath('userData'), 'debug-adapters', 'js-debug')
}

/**
 * Get the expected path to the dapDebugServer.js entry point
 */
function getServerScriptPath(): string {
  return path.join(getJsDebugBaseDir(), 'js-debug', 'src', 'dapDebugServer.js')
}

/**
 * Ensure the js-debug DAP server is downloaded and available.
 * Downloads from GitHub releases if not already present.
 * @returns Path to dapDebugServer.js
 */
export async function ensureJsDebugServer(): Promise<string> {
  const serverPath = getServerScriptPath()

  try {
    await fs.promises.access(serverPath, fs.constants.R_OK)
    return serverPath
  } catch {
    // Not yet downloaded — proceed
  }

  console.log('[js-debug] Downloading standalone DAP server...')

  const baseDir = getJsDebugBaseDir()
  await fs.promises.mkdir(baseDir, { recursive: true })

  const tarballPath = path.join(baseDir, `js-debug-dap-${JS_DEBUG_VERSION}.tar.gz`)

  // Download the tarball
  await downloadFile(JS_DEBUG_TARBALL_URL, tarballPath)

  // Extract with tar
  await new Promise<void>((resolve, reject) => {
    execFile('tar', ['xzf', tarballPath, '-C', baseDir], (err) => {
      if (err) reject(new Error(`Failed to extract js-debug: ${err.message}`))
      else resolve()
    })
  })

  // Clean up tarball
  await fs.promises.unlink(tarballPath).catch(() => {})

  // Verify extraction
  try {
    await fs.promises.access(serverPath, fs.constants.R_OK)
  } catch {
    throw new Error(`js-debug extraction succeeded but ${serverPath} not found`)
  }

  console.log('[js-debug] DAP server ready')
  return serverPath
}

/**
 * Launch the js-debug DAP server on a free TCP port.
 * @returns The port and spawned child process
 */
export async function launchJsDebugServer(serverPath: string): Promise<{ port: number; serverProcess: ChildProcess }> {
  const port = await findFreePort()
  const host = '127.0.0.1'

  const serverProcess = spawn('node', [serverPath, String(port), host], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: path.dirname(path.dirname(serverPath)), // js-debug root
    env: { ...process.env }
  })

  // Collect stderr for error reporting
  let stderrOutput = ''
  serverProcess.stderr?.on('data', (data: Buffer) => {
    stderrOutput += data.toString()
    console.error('[js-debug stderr]', data.toString())
  })

  // Detect early crashes: race the port wait against process exit
  const earlyExit = new Promise<never>((_, reject) => {
    serverProcess.once('exit', (code, signal) => {
      reject(new Error(
        `js-debug server exited unexpectedly (code=${code}, signal=${signal})` +
        (stderrOutput ? `\n${stderrOutput}` : '')
      ))
    })
    serverProcess.once('error', (err) => {
      reject(new Error(`Failed to spawn js-debug server: ${err.message}`))
    })
  })

  await Promise.race([
    waitForPort(port, host, 5000),
    earlyExit
  ])

  // Clear the early-exit listener now that the server is ready
  serverProcess.removeAllListeners('exit')
  serverProcess.removeAllListeners('error')

  return { port, serverProcess }
}

/**
 * Find a free TCP port by binding to port 0
 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo
      const port = addr.port
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

/**
 * Wait for a TCP port to become connectable
 */
function waitForPort(port: number, host: string, timeoutMs: number): Promise<void> {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    function tryConnect() {
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`js-debug server did not start within ${timeoutMs}ms`))
      }
      const sock = new net.Socket()
      sock.once('connect', () => {
        sock.destroy()
        resolve()
      })
      sock.once('error', () => {
        sock.destroy()
        setTimeout(tryConnect, 200)
      })
      sock.connect(port, host)
    }
    tryConnect()
  })
}

/**
 * Download a file, following redirects (GitHub releases redirect to CDN)
 */
function downloadFile(url: string, dest: string, maxRedirects = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) {
      return reject(new Error('Too many redirects'))
    }

    https.get(url, (res) => {
      // Follow redirects
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume() // consume response to free up memory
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
    }).on('error', (err) => {
      reject(new Error(`Download failed: ${err.message}`))
    })
  })
}
