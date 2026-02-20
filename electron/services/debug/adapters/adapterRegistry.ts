/**
 * Debug Adapter Registry - Defines built-in debug adapters
 */
import * as path from 'path'
import * as os from 'os'

/**
 * Supported debug adapter types
 */
export type AdapterType = 'node' | 'chrome' | 'python' | 'cppdbg' | 'lldb' | 'go'

/**
 * Information about a debug adapter
 */
export interface AdapterInfo {
  /** Adapter type identifier */
  type: AdapterType
  /** Display name */
  displayName: string
  /** File extensions this adapter handles */
  languages: string[]
  /** Whether the adapter is installed/available */
  installed: boolean
  /** Adapter version if available */
  version?: string
  /** Path to the adapter binary */
  binaryPath?: string
  /** Description */
  description?: string
}

/**
 * Definition of a debug adapter
 */
export interface AdapterDefinition {
  /** Adapter type identifier */
  type: AdapterType
  /** Display name */
  displayName: string
  /** File extensions this adapter handles */
  languages: string[]
  /** Description */
  description: string
  /** How to resolve the adapter binary */
  resolvePaths: AdapterResolvePath[]
  /** Default launch configuration template */
  defaultLaunchConfig: Record<string, unknown>
  /** Environment variables required */
  requiredEnv?: string[]
}

/**
 * Ways to find an adapter binary
 */
export interface AdapterResolvePath {
  /** Type of resolution */
  type: 'vscode-extension' | 'system-path' | 'npm-global' | 'pip-module' | 'custom'
  /** For vscode-extension: the extension ID */
  extensionId?: string
  /** For vscode-extension: relative path to binary within extension */
  relativePath?: string
  /** For system-path: the command name */
  command?: string
  /** For pip-module: the module name */
  moduleName?: string
  /** For npm-global: the package name */
  packageName?: string
  /** Platform-specific overrides */
  platform?: {
    darwin?: Partial<AdapterResolvePath>
    linux?: Partial<AdapterResolvePath>
    win32?: Partial<AdapterResolvePath>
  }
}

/**
 * Built-in adapter definitions
 */
export const BUILTIN_ADAPTERS: AdapterDefinition[] = [
  // Node.js / JavaScript / TypeScript
  {
    type: 'node',
    displayName: 'Node.js',
    languages: ['javascript', 'typescript', 'js', 'ts', 'mjs', 'cjs'],
    description: 'Debug Node.js applications using js-debug',
    resolvePaths: [
      {
        type: 'vscode-extension',
        extensionId: 'ms-vscode.js-debug',
        relativePath: 'src/dapDebugServer.js'
      },
      {
        type: 'vscode-extension',
        extensionId: 'ms-vscode.js-debug-nightly',
        relativePath: 'src/dapDebugServer.js'
      }
    ],
    defaultLaunchConfig: {
      type: 'node',
      request: 'launch',
      name: 'Launch Node.js',
      program: '${workspaceFolder}/index.js',
      cwd: '${workspaceFolder}',
      console: 'integratedTerminal',
      skipFiles: ['<node_internals>/**']
    }
  },

  // Chrome / Browser debugging (uses js-debug for CDP↔DAP bridge)
  {
    type: 'chrome',
    displayName: 'Chrome',
    languages: ['javascript', 'typescript', 'html'],
    description: 'Debug Chrome browser applications using js-debug',
    resolvePaths: [
      {
        type: 'vscode-extension',
        extensionId: 'ms-vscode.js-debug',
        // js-debug ships its DAP server under src/ even in the installed extension.
        // This path is stable across both the stable and nightly builds and matches
        // how the node adapter is resolved. If a future release moves the file,
        // update this path to match (e.g. 'out/src/dapDebugServer.js').
        relativePath: 'src/dapDebugServer.js'
      },
      {
        type: 'vscode-extension',
        extensionId: 'ms-vscode.js-debug-nightly',
        relativePath: 'src/dapDebugServer.js'
      }
    ],
    defaultLaunchConfig: {
      type: 'chrome',
      request: 'launch',
      name: 'Launch Chrome',
      url: 'http://localhost:3000',
      webRoot: '${workspaceFolder}',
      sourceMaps: true
    }
  },

  // Python
  {
    type: 'python',
    displayName: 'Python',
    languages: ['python', 'py'],
    description: 'Debug Python applications using debugpy',
    resolvePaths: [
      {
        type: 'vscode-extension',
        extensionId: 'ms-python.python',
        relativePath: 'bundled/debugpy/adapter'
      },
      {
        type: 'pip-module',
        moduleName: 'debugpy'
      }
      // NOTE: No system-path fallback. A bare `python` binary is not a DAP
      // adapter. debugpy must be importable (verified by the pip-module check
      // above). If debugpy is absent, the user needs to install it explicitly.
    ],
    defaultLaunchConfig: {
      type: 'python',
      request: 'launch',
      name: 'Launch Python',
      program: '${file}',
      cwd: '${workspaceFolder}',
      console: 'integratedTerminal',
      justMyCode: true
    },
    requiredEnv: ['PYTHONPATH']
  },

  // C/C++ with GDB (Linux/Windows)
  {
    type: 'cppdbg',
    displayName: 'C/C++ (GDB)',
    languages: ['c', 'cpp', 'c++', 'h', 'hpp'],
    description: 'Debug C/C++ applications using GDB',
    resolvePaths: [
      {
        type: 'vscode-extension',
        extensionId: 'ms-vscode.cpptools',
        relativePath: 'debugAdapters/bin/OpenDebugAD7',
        platform: {
          win32: { relativePath: 'debugAdapters/bin/OpenDebugAD7.exe' },
          darwin: { relativePath: 'debugAdapters/bin/OpenDebugAD7' }
        }
      }
      // NOTE: There is no system-path fallback for cppdbg. Raw `gdb` speaks
      // GDB MI protocol, not DAP. OpenDebugAD7 (bundled with ms-vscode.cpptools)
      // is the only supported DAP↔GDB MI translation layer.
    ],
    defaultLaunchConfig: {
      type: 'cppdbg',
      request: 'launch',
      name: 'Launch C/C++',
      program: '${workspaceFolder}/a.out',
      cwd: '${workspaceFolder}',
      MIMode: 'gdb',
      setupCommands: [
        {
          description: 'Enable pretty-printing for gdb',
          text: '-enable-pretty-printing',
          ignoreFailures: true
        }
      ]
    }
  },

  // C/C++ with LLDB (macOS preferred; also works on Linux with codelldb)
  {
    type: 'lldb',
    displayName: 'C/C++ (LLDB)',
    languages: ['c', 'cpp', 'c++', 'h', 'hpp', 'swift'],
    description: 'Debug C/C++ applications using LLDB (preferred on macOS)',
    resolvePaths: [
      // codelldb extension (vadimcn.vscode-lldb) — cross-platform, preferred when available
      {
        type: 'vscode-extension',
        extensionId: 'vadimcn.vscode-lldb',
        relativePath: 'adapter/codelldb',
        platform: {
          darwin: { relativePath: 'adapter/codelldb' },
          linux: { relativePath: 'adapter/codelldb' }
        }
      },
      // lldb-dap: ships with Xcode Command Line Tools on macOS 14+ (replaces lldb-vscode)
      {
        type: 'system-path',
        command: 'lldb-dap',
        platform: {
          darwin: { command: 'lldb-dap' },
          linux: { command: 'lldb-dap' }
        }
      },
      // lldb-vscode: legacy name, still present on older Xcode / some Linux distros
      {
        type: 'system-path',
        command: 'lldb-vscode',
        platform: {
          darwin: { command: 'lldb-vscode' },
          linux: { command: 'lldb-vscode' }
        }
      }
    ],
    defaultLaunchConfig: {
      type: 'lldb',
      request: 'launch',
      name: 'Launch with LLDB',
      program: '${workspaceFolder}/a.out',
      args: [],
      cwd: '${workspaceFolder}',
      stopOnEntry: false,
      // initCommands run before the inferior is created
      initCommands: [],
      // preRunCommands run right before launch
      preRunCommands: []
    }
  },

  // Go with Delve (dlv-dap mode)
  {
    type: 'go',
    displayName: 'Go',
    languages: ['go'],
    description: 'Debug Go applications using Delve (dlv dap mode)',
    resolvePaths: [
      // NOTE: The golang.go VS Code extension (>= v0.40) does NOT ship a standalone
      // debug adapter binary — it orchestrates `dlv dap` internally and only works
      // inside VS Code's extension host. Logos talks to `dlv dap` directly.
      // System dlv binary: `dlv dap` starts a DAP server on stdio (no --listen).
      {
        type: 'system-path',
        command: 'dlv',
        platform: {
          win32: { command: 'dlv.exe' }
        }
      }
    ],
    defaultLaunchConfig: {
      type: 'go',
      request: 'launch',
      name: 'Launch Go',
      mode: 'auto',
      program: '${workspaceFolder}',
      cwd: '${workspaceFolder}',
      args: [],
      env: {},
      buildFlags: ''
    }
  }
]

/**
 * Get common VS Code extension directories
 */
export function getVSCodeExtensionPaths(): string[] {
  const home = os.homedir()
  const platform = process.platform

  const paths: string[] = []

  // VS Code extensions
  if (platform === 'darwin') {
    paths.push(path.join(home, '.vscode', 'extensions'))
    paths.push(path.join(home, '.vscode-insiders', 'extensions'))
  } else if (platform === 'win32') {
    paths.push(path.join(home, '.vscode', 'extensions'))
    paths.push(path.join(home, '.vscode-insiders', 'extensions'))
  } else {
    // Linux
    paths.push(path.join(home, '.vscode', 'extensions'))
    paths.push(path.join(home, '.vscode-server', 'extensions'))
    paths.push(path.join(home, '.vscode-insiders', 'extensions'))
  }

  // Cursor extensions (if using Cursor editor)
  paths.push(path.join(home, '.cursor', 'extensions'))

  return paths
}

/**
 * Get the adapter definition by type
 */
export function getAdapterDefinition(type: AdapterType): AdapterDefinition | undefined {
  return BUILTIN_ADAPTERS.find(a => a.type === type)
}

/**
 * Get adapter types that support a given language
 */
export function getAdaptersForLanguage(language: string): AdapterDefinition[] {
  const lang = language.toLowerCase()
  return BUILTIN_ADAPTERS.filter(a =>
    a.languages.some(l => l.toLowerCase() === lang)
  )
}
