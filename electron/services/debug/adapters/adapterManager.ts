/**
 * Debug Adapter Manager - Discovers, resolves, and manages debug adapter lifecycle
 */
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { BrowserWindow } from 'electron'
import { StdioTransport } from '../transports/stdioTransport'
import { SocketTransport } from '../transports/socketTransport'
import { SSHTransport } from '../transports/sshTransport'
import type { ITransport, StdioTransportOptions, SocketTransportOptions, SSHTransportOptions } from '../transports/types'
import { createBuiltinTransport, isBuiltinAdapterType } from './builtinAdapterManager'
import {
  BUILTIN_ADAPTERS,
  getVSCodeExtensionPaths,
  getAdapterDefinition,
  getAdaptersForLanguage
} from './adapterRegistry'
import type { AdapterType, AdapterInfo, AdapterResolvePath } from './adapterRegistry'
import type { AdapterInstallInstructions } from '../types'

const execFileAsync = promisify(execFile)

/**
 * Serialized debug adapter descriptor returned by the extension host.
 * Mirrors what vscode.DebugAdapterExecutable / vscode.DebugAdapterServer serialize to.
 */
type ExtensionAdapterDescriptor =
  | { type: 'executable'; command: string; args: string[]; options?: { env?: Record<string, string>; cwd?: string } }
  | { type: 'server'; host: string; port: number }

type ExtensionHostResolver = (
  debugType: string,
  config: Record<string, unknown>
) => Promise<ExtensionAdapterDescriptor | null>

/** Module-level resolver injected by main.ts after both services start. */
let _extensionHostResolver: ExtensionHostResolver | null = null

/**
 * Wire in the extension host resolver so that AdapterManager can consult
 * installed extensions before falling back to the built-in adapter registry.
 * Call this once from main.ts after both debug and extension handlers are registered.
 */
export function setExtensionHostDescriptorResolver(resolver: ExtensionHostResolver): void {
  _extensionHostResolver = resolver
}

/**
 * Result of resolving an adapter
 */
interface ResolvedAdapter {
  type: AdapterType
  transport: 'stdio' | 'socket'
  /** Path to the adapter binary (for stdio) */
  binaryPath?: string
  /** Arguments to pass to the adapter binary (for stdio) */
  binaryArgs?: string[]
  /** Host for socket transport */
  host?: string
  /** Port for socket transport */
  port?: number
  /** How the adapter was resolved */
  resolvedVia: string
}

/**
 * Detected debugger in a workspace
 */
export interface DetectedDebugger {
  type: AdapterType
  displayName: string
  confidence: 'high' | 'medium' | 'low'
  reason: string
}

export class AdapterManager {
  private resolvedAdapters: Map<AdapterType, ResolvedAdapter> = new Map()
  private cachedAvailability: Map<AdapterType, boolean> = new Map()
  /** Cache of workspace folder → resolved venv Python path (or null if none found). */
  private venvPythonCache: Map<string, string | null> = new Map()
  /** Getter for the main window, used to send adapter download progress to the renderer. */
  private getMainWindow: (() => BrowserWindow | null) | null = null

  /**
   * Set the main window getter so adapter downloads can report progress.
   * Called once from main.ts during service initialization.
   */
  setMainWindowGetter(getter: () => BrowserWindow | null): void {
    this.getMainWindow = getter
  }

  /**
   * Resolve the path to a debug adapter binary
   */
  async resolveAdapter(type: AdapterType): Promise<ResolvedAdapter | null> {
    // Check cache
    const cached = this.resolvedAdapters.get(type)
    if (cached) return cached

    const definition = getAdapterDefinition(type)
    if (!definition) return null

    for (const resolvePath of definition.resolvePaths) {
      const resolved = await this.tryResolvePath(type, resolvePath)
      if (resolved) {
        this.resolvedAdapters.set(type, resolved)
        return resolved
      }
    }

    return null
  }

  /**
   * Create a transport for the given adapter type
   */
  async createTransport(type: AdapterType, workspaceFolder?: string, config?: Record<string, unknown>): Promise<ITransport> {
    // 1. Ask installed extensions first — extensions may override built-in resolution
    //    (e.g. ms-python.python provides debugpy, golang.go provides dlv, etc.)
    if (_extensionHostResolver && config) {
      try {
        const descriptor = await _extensionHostResolver(type, config)
        if (descriptor) {
          if (descriptor.type === 'executable') {
            const options: StdioTransportOptions = {
              adapterPath: descriptor.command,
              adapterArgs: descriptor.args,
              cwd: descriptor.options?.cwd ?? workspaceFolder,
              env: descriptor.options?.env
            }
            return new StdioTransport(options)
          }
          if (descriptor.type === 'server') {
            const options: SocketTransportOptions = {
              host: descriptor.host,
              port: descriptor.port
            }
            return new SocketTransport(options)
          }
        }
      } catch {
        // Extension host unavailable or factory threw — fall through to built-in registry
      }
    }

    // 2. For Python, try venv Python first (workspace-specific, bypasses global cache).
    //    The probe result (path or null) is memoized per workspace to avoid spawning
    //    a subprocess on every session start.
    if (type === 'python' && workspaceFolder) {
      let venvPython: string | null
      if (this.venvPythonCache.has(workspaceFolder)) {
        venvPython = this.venvPythonCache.get(workspaceFolder)!
      } else {
        venvPython = await this.findVenvPython(workspaceFolder)
        this.venvPythonCache.set(workspaceFolder, venvPython)
      }
      if (venvPython) {
        try {
          await execFileAsync(venvPython, ['-c', 'import debugpy'])
          const options: StdioTransportOptions = {
            adapterPath: venvPython,
            adapterArgs: ['-m', 'debugpy.adapter'],
            cwd: workspaceFolder
          }
          return new StdioTransport(options)
        } catch {
          // debugpy not available in this venv, fall through to builtin / global resolution
        }
      }
    }

    // 3. Try built-in adapters (js-debug, debugpy) — auto-downloads on first use.
    //    This runs before the VS Code extension path fallback so that Logos works
    //    out-of-the-box without requiring VS Code to be installed.
    if (isBuiltinAdapterType(type)) {
      try {
        const builtinTransport = await createBuiltinTransport(
          type,
          workspaceFolder,
          config,
          this.getMainWindow ?? undefined
        )
        if (builtinTransport) return builtinTransport
      } catch (builtinErr) {
        console.warn(`[adapter-manager] Builtin adapter for '${type}' failed:`, builtinErr)
        // Fall through to registry-based resolution
      }
    }

    // 4. Fall back to adapter registry (VS Code extension paths on disk, system PATH, etc.)
    const resolved = await this.resolveAdapter(type)
    if (!resolved) {
      throw new Error(`Debug adapter '${type}' not found. Please install the required debugger.`)
    }

    if (resolved.transport === 'socket' && resolved.host && resolved.port) {
      const options: SocketTransportOptions = {
        host: resolved.host,
        port: resolved.port
      }
      return new SocketTransport(options)
    }

    // Default: stdio transport
    if (!resolved.binaryPath) {
      throw new Error(`No binary path found for adapter '${type}'`)
    }

    const options: StdioTransportOptions = {
      adapterPath: resolved.binaryPath,
      adapterArgs: resolved.binaryArgs,
      cwd: workspaceFolder
    }
    return new StdioTransport(options)
  }

  /**
   * Create an SSH transport for remote debugging
   */
  createSSHTransport(options: SSHTransportOptions): ITransport {
    return new SSHTransport(options)
  }

  /**
   * Get all available (installed) adapters
   */
  async getAvailableAdapters(): Promise<AdapterInfo[]> {
    const results: AdapterInfo[] = []

    for (const definition of BUILTIN_ADAPTERS) {
      const resolved = await this.resolveAdapter(definition.type)
      const installed = resolved !== null
      this.cachedAvailability.set(definition.type, installed)

      results.push({
        type: definition.type,
        displayName: definition.displayName,
        languages: definition.languages,
        installed,
        binaryPath: resolved?.binaryPath,
        description: definition.description
      })
    }

    return results
  }

  /**
   * Get only installed adapters
   */
  async getInstalledAdapters(): Promise<AdapterInfo[]> {
    const all = await this.getAvailableAdapters()
    return all.filter(a => a.installed)
  }

  /**
   * Detect which debuggers are relevant for a workspace
   */
  async detectDebuggers(workspaceFolder: string): Promise<DetectedDebugger[]> {
    const detected: DetectedDebugger[] = []

    try {
      const files = await fs.promises.readdir(workspaceFolder)
      const fileNames = files.map(f => f.toLowerCase())

      // Node.js detection
      if (fileNames.includes('package.json') || fileNames.includes('tsconfig.json')) {
        detected.push({
          type: 'node',
          displayName: 'Node.js',
          confidence: 'high',
          reason: 'Found package.json or tsconfig.json'
        })
      }

      // Python detection
      if (fileNames.some(f => f.endsWith('.py')) ||
          fileNames.includes('requirements.txt') ||
          fileNames.includes('setup.py') ||
          fileNames.includes('pyproject.toml')) {
        detected.push({
          type: 'python',
          displayName: 'Python',
          confidence: 'high',
          reason: 'Found Python files or configuration'
        })
      }

      // Go detection
      if (fileNames.includes('go.mod') || fileNames.includes('go.sum')) {
        detected.push({
          type: 'go',
          displayName: 'Go',
          confidence: 'high',
          reason: 'Found go.mod'
        })
      }

      // C/C++ detection
      if (fileNames.includes('makefile') ||
          fileNames.includes('cmakeLists.txt') ||
          fileNames.includes('cmakelists.txt') ||
          fileNames.some(f => f.endsWith('.c') || f.endsWith('.cpp') || f.endsWith('.h'))) {
        const adapterType: AdapterType = process.platform === 'darwin' ? 'lldb' : 'cppdbg'
        detected.push({
          type: adapterType,
          displayName: process.platform === 'darwin' ? 'C/C++ (LLDB)' : 'C/C++ (GDB)',
          confidence: 'high',
          reason: 'Found C/C++ files or build system'
        })
      }

      // Chrome / Frontend detection
      if (!detected.some(d => d.type === 'chrome')) {
        if (fileNames.includes('package.json')) {
          try {
            const pkgContent = await fs.promises.readFile(path.join(workspaceFolder, 'package.json'), 'utf-8')
            const pkg = JSON.parse(pkgContent) as Record<string, unknown>
            const scripts = pkg.scripts as Record<string, string> | undefined
            if (scripts) {
              const scriptValues = Object.values(scripts).join(' ')
              if (scriptValues.includes('vite') || scriptValues.includes('next') ||
                  scriptValues.includes('ng serve') || scriptValues.includes('webpack') ||
                  scriptValues.includes('react-scripts')) {
                detected.push({
                  type: 'chrome',
                  displayName: 'Chrome',
                  confidence: 'high',
                  reason: 'Found frontend project'
                })
              }
            }
          } catch { /* no package.json or invalid JSON */ }
        }

        if (!detected.some(d => d.type === 'chrome') && fileNames.includes('index.html')) {
          detected.push({
            type: 'chrome',
            displayName: 'Chrome',
            confidence: 'medium',
            reason: 'Found index.html at workspace root'
          })
        }
      }

      // Check file extensions for medium confidence
      for (const file of files) {
        const ext = path.extname(file).toLowerCase()
        const matchingAdapters = getAdaptersForLanguage(ext.replace('.', ''))
        for (const adapter of matchingAdapters) {
          if (!detected.some(d => d.type === adapter.type)) {
            detected.push({
              type: adapter.type,
              displayName: adapter.displayName,
              confidence: 'medium',
              reason: `Found ${ext} files`
            })
          }
        }
      }
    } catch {
      // If we can't read the directory, return empty
    }

    return detected
  }

  /**
   * Clear resolved adapter cache
   */
  clearCache(): void {
    this.resolvedAdapters.clear()
    this.cachedAvailability.clear()
    this.venvPythonCache.clear()
  }

  /**
   * Return human-readable install instructions for a missing adapter.
   * Shown in the UI when a debug session cannot be started because the
   * required tool is not installed.
   */
  getInstallInstructions(type: string): AdapterInstallInstructions {
    const platform = process.platform
    switch (type) {
      case 'python':
        return {
          steps: [
            '# Install debugpy via pip:',
            'pip install debugpy',
            '',
            '# Or using pip3:',
            'pip3 install debugpy'
          ],
          url: 'https://github.com/microsoft/debugpy'
        }

      case 'go':
        return {
          steps: [
            '# Install Delve (dlv) via go:',
            'go install github.com/go-delve/delve/cmd/dlv@latest',
            '',
            '# Ensure $GOPATH/bin is in your PATH, then verify:',
            'dlv version'
          ],
          url: 'https://github.com/go-delve/delve'
        }

      case 'lldb':
        if (platform === 'darwin') {
          return {
            steps: [
              '# Install Xcode Command Line Tools (includes lldb-dap):',
              'xcode-select --install',
              '',
              '# Or install the vadimcn.vscode-lldb extension:',
              '# https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb'
            ],
            url: 'https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb'
          }
        }
        return {
          steps: [
            '# Install LLDB on Ubuntu/Debian:',
            'sudo apt-get install lldb',
            '',
            '# Install LLDB on Fedora/RHEL:',
            'sudo dnf install lldb',
            '',
            '# Or install the vadimcn.vscode-lldb extension:',
            '# https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb'
          ],
          url: 'https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb'
        }

      case 'cppdbg':
        if (platform === 'darwin') {
          return {
            steps: [
              '# On macOS, prefer the lldb adapter instead.',
              '# For cppdbg (OpenDebugAD7), install the ms-vscode.cpptools extension from VS Code:',
              '# https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools',
              '',
              '# Or switch to the lldb adapter type which uses native macOS LLDB.'
            ],
            url: 'https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools'
          }
        }
        return {
          steps: [
            '# Install GDB on Ubuntu/Debian:',
            'sudo apt-get install gdb',
            '',
            '# Install GDB on Fedora/RHEL:',
            'sudo dnf install gdb',
            '',
            '# OpenDebugAD7 (cppdbg adapter) ships with the ms-vscode.cpptools extension:',
            '# https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools'
          ],
          url: 'https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools'
        }

      case 'node':
      case 'chrome':
        return {
          steps: [
            '# Install the js-debug extension from VS Code marketplace:',
            '# https://marketplace.visualstudio.com/items?itemName=ms-vscode.js-debug',
            '',
            '# Or install the nightly build:',
            '# https://marketplace.visualstudio.com/items?itemName=ms-vscode.js-debug-nightly'
          ],
          url: 'https://marketplace.visualstudio.com/items?itemName=ms-vscode.js-debug'
        }

      default:
        return {
          steps: [`请安装 '${type}' 类型的调试适配器。`]
        }
    }
  }

  // ============ Private Methods ============

  private async tryResolvePath(type: AdapterType, resolvePath: AdapterResolvePath): Promise<ResolvedAdapter | null> {
    // Apply platform-specific overrides
    const platform = process.platform as 'darwin' | 'linux' | 'win32'
    const platformOverride = resolvePath.platform?.[platform]
    const effectivePath = platformOverride ? { ...resolvePath, ...platformOverride } : resolvePath

    switch (effectivePath.type) {
      case 'vscode-extension':
        return this.resolveVSCodeExtension(type, effectivePath)
      case 'system-path':
        return this.resolveSystemPath(type, effectivePath)
      case 'pip-module':
        return this.resolvePipModule(type, effectivePath)
      case 'npm-global':
        return this.resolveNpmGlobal(type, effectivePath)
      default:
        return null
    }
  }

  private async resolveVSCodeExtension(type: AdapterType, resolvePath: AdapterResolvePath): Promise<ResolvedAdapter | null> {
    if (!resolvePath.extensionId || !resolvePath.relativePath) return null

    const extensionDirs = getVSCodeExtensionPaths()

    for (const extensionDir of extensionDirs) {
      try {
        // VS Code extension dirs have names like "publisher.name-version"
        const entries = await fs.promises.readdir(extensionDir)
        const matchingDirs = entries.filter(e =>
          e.toLowerCase().startsWith(resolvePath.extensionId!.toLowerCase())
        )

        // Sort by version (descending) to get latest
        matchingDirs.sort().reverse()

        for (const dir of matchingDirs) {
          const binaryPath = path.join(extensionDir, dir, resolvePath.relativePath!)
          try {
            await fs.promises.access(binaryPath, fs.constants.X_OK)
            return {
              type,
              transport: 'stdio',
              binaryPath,
              resolvedVia: `VS Code extension: ${resolvePath.extensionId}`
            }
          } catch {
            // Not executable, try js files
            if (binaryPath.endsWith('.js')) {
              try {
                await fs.promises.access(binaryPath, fs.constants.R_OK)
                return {
                  type,
                  transport: 'stdio',
                  binaryPath: 'node',
                  binaryArgs: [binaryPath],
                  resolvedVia: `VS Code extension: ${resolvePath.extensionId} (via node)`
                }
              } catch {
                // File not readable
              }
            }
          }
        }
      } catch {
        // Extension directory doesn't exist
      }
    }

    return null
  }

  private async resolveSystemPath(type: AdapterType, resolvePath: AdapterResolvePath): Promise<ResolvedAdapter | null> {
    if (!resolvePath.command) return null

    try {
      const { stdout } = await execFileAsync('which', [resolvePath.command])
      const binaryPath = stdout.trim()
      if (binaryPath) {
        // Special handling for specific adapter types
        const args = this.getSystemPathArgs(type, binaryPath)
        return {
          type,
          transport: 'stdio',
          binaryPath: args.binary,
          binaryArgs: args.args,
          resolvedVia: `System PATH: ${resolvePath.command}`
        }
      }
    } catch {
      // Command not found in PATH
    }

    return null
  }

  private async resolvePipModule(type: AdapterType, resolvePath: AdapterResolvePath): Promise<ResolvedAdapter | null> {
    if (!resolvePath.moduleName) return null

    // Try python -m debugpy.adapter
    const pythonCommands = ['python3', 'python']

    for (const python of pythonCommands) {
      try {
        await execFileAsync(python, ['-c', `import ${resolvePath.moduleName}`])
        return {
          type,
          transport: 'stdio',
          binaryPath: python,
          binaryArgs: ['-m', `${resolvePath.moduleName}.adapter`],
          resolvedVia: `pip module: ${resolvePath.moduleName} (via ${python})`
        }
      } catch {
        // Module not installed for this python
      }
    }

    return null
  }

  private async resolveNpmGlobal(type: AdapterType, resolvePath: AdapterResolvePath): Promise<ResolvedAdapter | null> {
    if (!resolvePath.packageName) return null

    try {
      // Get npm global prefix
      const { stdout: prefixStdout } = await execFileAsync('npm', ['config', 'get', 'prefix'])
      const npmPrefix = prefixStdout.trim()

      if (!npmPrefix) return null

      // Determine bin directory and node_modules path based on platform
      const isWindows = process.platform === 'win32'
      const binDir = isWindows ? npmPrefix : path.join(npmPrefix, 'bin')
      const nodeModulesDir = isWindows
        ? path.join(npmPrefix, 'node_modules')
        : path.join(npmPrefix, 'lib', 'node_modules')

      // First, check for executable in bin directory
      const binName = resolvePath.command || resolvePath.packageName
      const binPath = path.join(binDir, isWindows ? `${binName}.cmd` : binName)

      try {
        await fs.promises.access(binPath, fs.constants.X_OK)
        return {
          type,
          transport: 'stdio',
          binaryPath: binPath,
          resolvedVia: `npm global: ${resolvePath.packageName} (bin)`
        }
      } catch {
        // Bin not found or not executable, try package entry point
      }

      // Check node_modules for package.json to find entry point
      const packageDir = path.join(nodeModulesDir, resolvePath.packageName)
      const packageJsonPath = path.join(packageDir, 'package.json')

      try {
        const packageJsonContent = await fs.promises.readFile(packageJsonPath, 'utf-8')
        const packageJson = JSON.parse(packageJsonContent)

        // Try to find the main entry point or bin entry
        let entryPoint: string | null = null

        if (typeof packageJson.bin === 'string') {
          entryPoint = path.join(packageDir, packageJson.bin)
        } else if (typeof packageJson.bin === 'object' && packageJson.bin[binName]) {
          entryPoint = path.join(packageDir, packageJson.bin[binName])
        } else if (packageJson.main) {
          entryPoint = path.join(packageDir, packageJson.main)
        }

        if (entryPoint) {
          try {
            await fs.promises.access(entryPoint, fs.constants.R_OK)
            // Determine if it's a JS file that needs node
            if (entryPoint.endsWith('.js')) {
              return {
                type,
                transport: 'stdio',
                binaryPath: 'node',
                binaryArgs: [entryPoint],
                resolvedVia: `npm global: ${resolvePath.packageName} (via node)`
              }
            } else {
              return {
                type,
                transport: 'stdio',
                binaryPath: entryPoint,
                resolvedVia: `npm global: ${resolvePath.packageName} (entry)`
              }
            }
          } catch {
            // Entry point not accessible
          }
        }
      } catch {
        // package.json not found or not readable
      }
    } catch {
      // npm config failed - npm may not be installed
    }

    return null
  }

  /**
   * Find a Python binary inside a virtual environment in the workspace.
   * Checks common venv directory names and pyenv shims.
   * Returns the first accessible+executable Python path, or null if none found.
   */
  private async findVenvPython(workspaceFolder: string): Promise<string | null> {
    const venvDirs = ['.venv', 'venv', 'env', '.env']
    const isWindows = process.platform === 'win32'

    for (const dir of venvDirs) {
      const candidates = isWindows
        ? [path.join(workspaceFolder, dir, 'Scripts', 'python.exe')]
        : [
            path.join(workspaceFolder, dir, 'bin', 'python3'),
            path.join(workspaceFolder, dir, 'bin', 'python')
          ]

      for (const candidate of candidates) {
        try {
          await fs.promises.access(candidate, fs.constants.X_OK)
          return candidate
        } catch {
          // Not accessible or not executable
        }
      }
    }

    // Try pyenv shims — check both python3 and python since pyenv may only expose one
    const pyenvRoot = process.env.PYENV_ROOT || path.join(os.homedir(), '.pyenv')
    for (const shimName of ['python3', 'python']) {
      const pyenvShim = path.join(pyenvRoot, 'shims', shimName)
      try {
        await fs.promises.access(pyenvShim, fs.constants.X_OK)
        return pyenvShim
      } catch {
        // pyenv shim not available
      }
    }

    return null
  }

  /**
   * Get the correct binary and args for system-path resolved adapters
   */
  private getSystemPathArgs(type: AdapterType, binaryPath: string): { binary: string; args: string[] } {
    switch (type) {
      case 'python':
        // Use python -m debugpy.adapter
        return { binary: binaryPath, args: ['-m', 'debugpy.adapter'] }

      case 'go':
        // `dlv dap` (no --listen) uses stdio for DAP communication directly.
        // `dlv dap --listen addr` binds a TCP socket and requires a SocketTransport
        // plus port discovery from stderr — avoid that complexity here.
        return { binary: binaryPath, args: ['dap'] }

      case 'lldb':
        // Both lldb-dap and lldb-vscode accept no extra arguments when used as a
        // stdio-based DAP server. codelldb (from vadimcn.vscode-lldb) is handled
        // via vscode-extension resolution and also accepts no extra args here.
        return { binary: binaryPath, args: [] }

      default:
        return { binary: binaryPath, args: [] }
    }
  }
}

// Singleton instance
let adapterManagerInstance: AdapterManager | null = null

export function getAdapterManager(): AdapterManager {
  if (!adapterManagerInstance) {
    adapterManagerInstance = new AdapterManager()
  }
  return adapterManagerInstance
}
