/**
 * Built-in Adapter Manager
 *
 * Centralized manager for debug adapters that Logos bundles / auto-downloads.
 * Currently manages:
 *   - js-debug  (Node.js / Chrome)  — downloaded from GitHub releases
 *   - debugpy   (Python)            — installed via pip or PyPI wheel
 *
 * This sits in the adapter resolution chain *before* the VS Code extension path
 * fallback but *after* the Extension Host resolver, so user-installed extensions
 * always take priority.
 */
import { BrowserWindow } from 'electron'
import { ensureJsDebugServer, launchJsDebugServer } from './jsDebugManager'
import { ensureDebugpy, getDebugpyVersion, removeDebugpy } from './debugpyManager'
import type { DebugpyDownloadProgress } from './debugpyManager'
import type { AdapterType } from './adapterRegistry'
import type { ITransport, StdioTransportOptions, SocketTransportOptions } from '../transports/types'
import { StdioTransport } from '../transports/stdioTransport'
import { SocketTransport } from '../transports/socketTransport'
import type { BuiltinAdapterId, BuiltinAdapterStatus, AdapterDownloadProgress } from '@shared/debug/types'

// Re-export shared types for convenience
export type { BuiltinAdapterId, BuiltinAdapterStatus, AdapterDownloadProgress }

/** Maps DAP adapter types to their builtin adapter ID */
const ADAPTER_TYPE_TO_BUILTIN: Partial<Record<AdapterType, BuiltinAdapterId>> = {
  node: 'js-debug',
  chrome: 'js-debug',
  python: 'debugpy'
}

/**
 * Get the builtin adapter ID for a given adapter type, or null if the type
 * is not served by a builtin adapter.
 */
export function getBuiltinIdForType(type: AdapterType): BuiltinAdapterId | null {
  return ADAPTER_TYPE_TO_BUILTIN[type] ?? null
}

/**
 * Check whether a given adapter type can be resolved by the builtin manager.
 */
export function isBuiltinAdapterType(type: string): boolean {
  return type in ADAPTER_TYPE_TO_BUILTIN
}

/**
 * Create a transport for a builtin adapter.
 * Downloads the adapter on first use if necessary.
 *
 * @param type       The DAP adapter type (e.g. 'node', 'python')
 * @param workspaceFolder  Current workspace root
 * @param config     The full debug configuration
 * @param getMainWindow  Getter for the main window (for progress events)
 * @returns A ready-to-use transport, or null if this type is not a builtin
 */
export async function createBuiltinTransport(
  type: AdapterType,
  workspaceFolder?: string,
  _config?: Record<string, unknown>,
  getMainWindow?: () => BrowserWindow | null
): Promise<ITransport | null> {
  const builtinId = getBuiltinIdForType(type)
  if (!builtinId) return null

  switch (builtinId) {
    case 'js-debug':
      return createJsDebugTransport(getMainWindow)
    case 'debugpy':
      return createDebugpyTransport(workspaceFolder, getMainWindow)
    default:
      return null
  }
}

/**
 * Get status of all builtin adapters
 */
export async function getBuiltinAdapterStatuses(): Promise<BuiltinAdapterStatus[]> {
  const [debugpyVersion] = await Promise.all([
    getDebugpyVersion()
  ])

  // js-debug: check if the server script exists
  let jsDebugInstalled = false
  try {
    const { app } = await import('electron')
    const path = await import('path')
    const fs = await import('fs')
    const serverPath = path.join(
      app.getPath('userData'),
      'debug-adapters', 'js-debug', 'js-debug', 'src', 'dapDebugServer.js'
    )
    await fs.promises.access(serverPath)
    jsDebugInstalled = true
  } catch {
    // Not installed yet
  }

  return [
    {
      id: 'js-debug',
      displayName: 'JavaScript Debugger (js-debug)',
      installed: jsDebugInstalled,
      version: jsDebugInstalled ? 'v1.105.0' : null,
      adapterTypes: ['node', 'chrome']
    },
    {
      id: 'debugpy',
      displayName: 'Python Debugger (debugpy)',
      installed: debugpyVersion !== null,
      version: debugpyVersion,
      adapterTypes: ['python']
    }
  ]
}

/**
 * Remove a builtin adapter installation
 */
export async function removeBuiltinAdapter(id: BuiltinAdapterId): Promise<void> {
  switch (id) {
    case 'js-debug': {
      const { app } = await import('electron')
      const path = await import('path')
      const fs = await import('fs')
      const baseDir = path.join(app.getPath('userData'), 'debug-adapters', 'js-debug')
      await fs.promises.rm(baseDir, { recursive: true, force: true })
      break
    }
    case 'debugpy':
      await removeDebugpy()
      break
  }
}

// ============ Private Helpers ============

/**
 * Create a transport for js-debug (Node.js / Chrome).
 * js-debug runs as a DAP server on a random TCP port.
 */
async function createJsDebugTransport(
  getMainWindow?: () => BrowserWindow | null
): Promise<ITransport> {
  sendProgress(getMainWindow, {
    adapterId: 'js-debug',
    phase: 'checking',
    message: 'Preparing JavaScript debugger...'
  })

  const serverPath = await ensureJsDebugServer()

  sendProgress(getMainWindow, {
    adapterId: 'js-debug',
    phase: 'installing',
    message: 'Starting js-debug DAP server...'
  })

  const { port } = await launchJsDebugServer(serverPath)

  sendProgress(getMainWindow, {
    adapterId: 'js-debug',
    phase: 'ready',
    message: 'JavaScript debugger ready'
  })

  const options: SocketTransportOptions = {
    host: '127.0.0.1',
    port
  }
  return new SocketTransport(options)
}

/**
 * Create a transport for debugpy (Python).
 * debugpy runs as a DAP adapter via `python -m debugpy.adapter` on stdio.
 */
async function createDebugpyTransport(
  workspaceFolder?: string,
  getMainWindow?: () => BrowserWindow | null
): Promise<ITransport> {
  const onProgress = (progress: DebugpyDownloadProgress) => {
    sendProgress(getMainWindow, {
      adapterId: 'debugpy',
      phase: progress.phase,
      message: progress.message
    })
  }

  const { pythonPath, debugpyPath } = await ensureDebugpy(onProgress)

  const env: Record<string, string> = { ...process.env as Record<string, string> }
  if (debugpyPath) {
    // Prepend our managed debugpy to PYTHONPATH so it's importable
    env.PYTHONPATH = debugpyPath + (env.PYTHONPATH ? `:${env.PYTHONPATH}` : '')
  }

  const options: StdioTransportOptions = {
    adapterPath: pythonPath,
    adapterArgs: ['-m', 'debugpy.adapter'],
    cwd: workspaceFolder,
    env
  }
  return new StdioTransport(options)
}

/**
 * Send a download progress event to the renderer
 */
function sendProgress(
  getMainWindow: (() => BrowserWindow | null) | undefined,
  progress: AdapterDownloadProgress
): void {
  console.log(`[builtin-adapter] [${progress.adapterId}] ${progress.phase}: ${progress.message}`)
  if (!getMainWindow) return
  const win = getMainWindow()
  if (win && !win.isDestroyed()) {
    win.webContents.send('debug:adapterDownloadProgress', progress)
  }
}
