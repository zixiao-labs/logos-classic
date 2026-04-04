/**
 * Unit tests for LanguageDaemonService
 * Tests process lifecycle, JSON-RPC framing, notification routing, and LSP API helpers.
 * child_process.spawn and the electron app module are fully mocked.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EventEmitter } from 'events'
import { resetAllMocks } from '../../setup'

// ── child_process mock ─────────────────────────────────────────────

/**
 * Fake ChildProcess that captures stdin writes and lets tests push
 * data onto stdout / trigger process events.
 */
class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  stdin = {
    write: vi.fn(),
  }
  kill = vi.fn()
  removeAllListeners = vi.fn().mockImplementation(() => {
    super.removeAllListeners()
    return this
  })

  /** Helper: simulate bytes arriving on stdout */
  pushStdout(data: string) {
    this.stdout.emit('data', Buffer.from(data))
  }

  /** Helper: simulate process exit */
  exit(code: number | null = 0) {
    this.emit('exit', code)
  }
}

let fakeProcess: FakeChildProcess

const mockSpawn = vi.hoisted(() => vi.fn())

vi.mock('child_process', () => ({
  spawn: mockSpawn,
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: vi.fn(() => '/tmp/test'),
    getVersion: vi.fn(() => '1.0.0'),
  },
  BrowserWindow: vi.fn(),
}))

// ── Helpers ────────────────────────────────────────────────────────

/**
 * Build a valid LSP framed message string from a plain JS object.
 */
function frameMessage(obj: object): string {
  const body = JSON.stringify(obj)
  return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
}

/**
 * Build a JSON-RPC response for a given request id.
 */
function rpcResponse(id: number, result: unknown): string {
  return frameMessage({ jsonrpc: '2.0', id, result })
}

/**
 * Build a JSON-RPC error response for a given request id.
 */
function rpcErrorResponse(id: number, message: string): string {
  return frameMessage({ jsonrpc: '2.0', id, error: { code: -32603, message } })
}

/**
 * Build a JSON-RPC notification.
 */
function rpcNotification(method: string, params: unknown): string {
  return frameMessage({ jsonrpc: '2.0', method, params })
}

// ── Import after mocks ─────────────────────────────────────────────

import { LanguageDaemonService, cleanupLanguageDaemon, getLanguageDaemonService } from '../../../electron/services/languageDaemonService'

// ── Tests ──────────────────────────────────────────────────────────

describe('LanguageDaemonService', () => {
  let service: LanguageDaemonService
  const mockGetMainWindow = vi.fn().mockReturnValue(null)

  beforeEach(() => {
    resetAllMocks()
    fakeProcess = new FakeChildProcess()
    mockSpawn.mockReturnValue(fakeProcess)
    service = new LanguageDaemonService(mockGetMainWindow)
  })

  afterEach(async () => {
    // Ensure the service is stopped cleanly so no dangling timers remain.
    // Suppress errors — we don't care about stop errors in teardown.
    try { await service.stop() } catch { /* ignore */ }
  })

  // ── Constructor ────────────────────────────────────────────────

  describe('constructor', () => {
    it('creates service instance as an EventEmitter', () => {
      expect(service).toBeDefined()
      expect(typeof service.on).toBe('function')
      expect(typeof service.emit).toBe('function')
    })

    it('reports not running before start()', () => {
      expect(service.isRunning()).toBe(false)
    })
  })

  // ── isRunning ──────────────────────────────────────────────────

  describe('isRunning()', () => {
    it('returns false when no process has been spawned', () => {
      expect(service.isRunning()).toBe(false)
    })
  })

  // ── setProjectRoot ─────────────────────────────────────────────

  describe('setProjectRoot()', () => {
    it('stores the project root (no error when daemon not yet running)', () => {
      // Should not throw even with no running process
      expect(() => service.setProjectRoot('/home/user/myproject')).not.toThrow()
    })
  })

  // ── sendRequest (daemon not started) ──────────────────────────

  describe('sendRequest() before start()', () => {
    it('rejects with "Daemon not started"', async () => {
      await expect(service.sendRequest('textDocument/definition', {})).rejects.toThrow('Daemon not started')
    })
  })

  // ── sendNotification (daemon not started) ─────────────────────

  describe('sendNotification() before start()', () => {
    it('does not throw when process is absent', () => {
      expect(() => service.sendNotification('initialized', {})).not.toThrow()
    })
  })

  // ── Document API when daemon not running ──────────────────────

  describe('LSP API helpers (daemon not running)', () => {
    it('getCompletions returns empty list when not running', async () => {
      const result = await service.getCompletions('file:///a.ts', 1, 0)
      expect(result).toEqual({ isIncomplete: false, items: [] })
    })

    it('getDefinition returns null when not running', async () => {
      expect(await service.getDefinition('file:///a.ts', 0, 0)).toBeNull()
    })

    it('getReferences returns empty array when not running', async () => {
      expect(await service.getReferences('file:///a.ts', 0, 0)).toEqual([])
    })

    it('getHover returns null when not running', async () => {
      expect(await service.getHover('file:///a.ts', 0, 0)).toBeNull()
    })

    it('getDocumentSymbols returns empty array when not running', async () => {
      expect(await service.getDocumentSymbols('file:///a.ts')).toEqual([])
    })

    it('searchSymbols returns empty array when not running', async () => {
      expect(await service.searchSymbols('MyClass')).toEqual([])
    })

    it('getDiagnostics returns empty full result when not running', async () => {
      expect(await service.getDiagnostics('file:///a.ts')).toEqual({ kind: 'full', items: [] })
    })

    it('prepareRename returns null when not running', async () => {
      expect(await service.prepareRename('file:///a.ts', 0, 0)).toBeNull()
    })

    it('rename returns null when not running', async () => {
      expect(await service.rename('file:///a.ts', 0, 0, 'newName')).toBeNull()
    })

    it('getRefactorActions returns empty array when not running', async () => {
      expect(await service.getRefactorActions('file:///a.ts', 0, 0, 1, 5)).toEqual([])
    })

    it('extractVariable returns failure when not running', async () => {
      const result = await service.extractVariable('file:///a.ts', 0, 0, 0, 5, 'x') as { success: boolean }
      expect(result).toMatchObject({ success: false })
    })

    it('extractMethod returns failure when not running', async () => {
      const result = await service.extractMethod('file:///a.ts', 0, 0, 5, 0, 'fn') as { success: boolean }
      expect(result).toMatchObject({ success: false })
    })

    it('canSafeDelete returns canDelete:false when not running', async () => {
      const result = await service.canSafeDelete('file:///a.ts', 0, 0, 1, 0) as { canDelete: boolean }
      expect(result).toMatchObject({ canDelete: false })
    })

    it('safeDelete returns failure when not running', async () => {
      const result = await service.safeDelete('file:///a.ts', 0, 0, 1, 0) as { success: boolean }
      expect(result).toMatchObject({ success: false })
    })

    it('getTodoItems returns empty array when not running', async () => {
      expect(await service.getTodoItems('file:///a.ts')).toEqual([])
    })

    it('getAllTodoItems returns empty array when not running', async () => {
      expect(await service.getAllTodoItems()).toEqual([])
    })

    it('getTodoStats returns zero stats when not running', async () => {
      expect(await service.getTodoStats()).toEqual({ total: 0, byKind: {} })
    })

    it('getUnusedSymbols returns empty array when not running', async () => {
      expect(await service.getUnusedSymbols('file:///a.ts')).toEqual([])
    })

    it('getSemanticTokens returns empty data when not running', async () => {
      expect(await service.getSemanticTokens('file:///a.ts')).toEqual({ data: [] })
    })

    it('getExternalLspStatus returns empty servers when not running', async () => {
      expect(await service.getExternalLspStatus()).toEqual({ servers: [] })
    })
  })

  // ── updateDocument when not running ───────────────────────────

  describe('updateDocument() when not running', () => {
    it('does not throw', () => {
      expect(() => service.updateDocument('file:///a.ts', 'new content')).not.toThrow()
    })
  })

  // ── closeDocument when not running ────────────────────────────

  describe('closeDocument() when not running', () => {
    it('does not throw', () => {
      expect(() => service.closeDocument('file:///a.ts')).not.toThrow()
    })
  })

  // ── stop() ────────────────────────────────────────────────────

  describe('stop()', () => {
    it('is a no-op when already stopped', async () => {
      // Should resolve without error
      await expect(service.stop()).resolves.toBeUndefined()
    })
  })

  // ── JSON-RPC framing: handleData ──────────────────────────────

  describe('JSON-RPC message framing', () => {
    /**
     * To test handleData we need an active process.  We manually wire up a
     * fake started state by calling start() and immediately resolving the
     * initialize request that start() awaits.
     */
    async function startAndResolveInit(): Promise<void> {
      const startPromise = service.start()

      // start() awaits the 'initialize' response — respond to request id=1
      // (first request sent by start)
      await vi.waitFor(() => {
        const calls = fakeProcess.stdin.write.mock.calls
        return calls.length > 0
      })

      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))

      // Also handle the logos/setMode request (id=2)
      await vi.waitFor(() => {
        return fakeProcess.stdin.write.mock.calls.length >= 2
      })
      fakeProcess.pushStdout(rpcResponse(2, {}))

      await startPromise
    }

    it('writes a correctly framed LSP message to stdin on sendRequest()', async () => {
      await startAndResolveInit()

      // Send a new request; respond to it to prevent timeout
      const reqPromise = service.sendRequest('workspace/symbol', { query: 'Foo' }, 5000)
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 3)

      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      expect(lastWrite).toMatch(/^Content-Length: \d+\r\n\r\n/)

      // Parse the body out of the frame
      const body = lastWrite.split('\r\n\r\n')[1]
      const parsed = JSON.parse(body)
      expect(parsed.jsonrpc).toBe('2.0')
      expect(parsed.method).toBe('workspace/symbol')
      expect(parsed.params).toEqual({ query: 'Foo' })
      expect(typeof parsed.id).toBe('number')

      // Resolve so the test doesn't hang
      fakeProcess.pushStdout(rpcResponse(parsed.id, []))
      await reqPromise
    })

    it('resolves sendRequest() with parsed result from framed response', async () => {
      await startAndResolveInit()

      const reqPromise = service.sendRequest('textDocument/hover', {}, 5000)
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 3)

      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      const body = lastWrite.split('\r\n\r\n')[1]
      const reqId = JSON.parse(body).id

      fakeProcess.pushStdout(rpcResponse(reqId, { contents: '**hover**' }))

      const result = await reqPromise
      expect(result).toEqual({ contents: '**hover**' })
    })

    it('rejects sendRequest() when response contains an error', async () => {
      await startAndResolveInit()

      const reqPromise = service.sendRequest('textDocument/definition', {}, 5000)
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 3)

      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      const reqId = JSON.parse(lastWrite.split('\r\n\r\n')[1]).id

      fakeProcess.pushStdout(rpcErrorResponse(reqId, 'symbol not found'))

      await expect(reqPromise).rejects.toThrow('symbol not found')
    })

    it('handles messages split across multiple data chunks', async () => {
      await startAndResolveInit()

      const reqPromise = service.sendRequest('textDocument/completion', {}, 5000)
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 3)

      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      const reqId = JSON.parse(lastWrite.split('\r\n\r\n')[1]).id

      // Build the full framed response, then split it in two
      const full = rpcResponse(reqId, { isIncomplete: false, items: [] })
      const half = Math.floor(full.length / 2)
      fakeProcess.pushStdout(full.slice(0, half))
      fakeProcess.pushStdout(full.slice(half))

      const result = await reqPromise
      expect(result).toEqual({ isIncomplete: false, items: [] })
    })
  })

  // ── Notification routing ──────────────────────────────────────

  describe('notification routing', () => {
    it('emits "diagnostics" event on textDocument/publishDiagnostics notification', async () => {
      const diagnosticsListener = vi.fn()
      service.on('diagnostics', diagnosticsListener)

      // Simulate the daemon being "started" by directly pushing a notification
      // We need to reach handleData; mimic an active process
      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      const diagParams = { uri: 'file:///a.ts', diagnostics: [{ message: 'unused var' }] }
      fakeProcess.pushStdout(rpcNotification('textDocument/publishDiagnostics', diagParams))

      expect(diagnosticsListener).toHaveBeenCalledWith(diagParams)
    })

    it('emits "indexingProgress" event on logos/indexingProgress notification', async () => {
      const progressListener = vi.fn()
      service.on('indexingProgress', progressListener)

      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      const progressParams = { done: false, indexed: 42, total: 100 }
      fakeProcess.pushStdout(rpcNotification('logos/indexingProgress', progressParams))

      expect(progressListener).toHaveBeenCalledWith(progressParams)
    })

    it('forwards publishDiagnostics to mainWindow.webContents.send when window is available', async () => {
      const mockSend = vi.fn()
      const mockWindow = { webContents: { send: mockSend } }
      mockGetMainWindow.mockReturnValue(mockWindow)

      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      const diagParams = { uri: 'file:///a.ts', diagnostics: [] }
      fakeProcess.pushStdout(rpcNotification('textDocument/publishDiagnostics', diagParams))

      expect(mockSend).toHaveBeenCalledWith('daemon:diagnostics', diagParams)
    })
  })

  // ── Process exit handling ────────────────────────────────────

  describe('process exit handling', () => {
    it('rejects all pending requests when the process exits', async () => {
      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      // Issue a request but do NOT respond to it
      const pendingRequest = service.sendRequest('textDocument/hover', {}, 30000)

      // Simulate unexpected process exit
      service['isShuttingDown'] = true   // prevent restart loop
      fakeProcess.exit(1)

      await expect(pendingRequest).rejects.toThrow('Daemon process exited')
    })

    it('reports isRunning() as false after process exit', async () => {
      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      expect(service.isRunning()).toBe(true)

      service['isShuttingDown'] = true
      fakeProcess.exit(0)

      expect(service.isRunning()).toBe(false)
    })
  })

  // ── openDocument / updateDocument / closeDocument ────────────

  describe('document state tracking', () => {
    it('openDocument stores document and sends didOpen notification', async () => {
      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      const writesBefore = fakeProcess.stdin.write.mock.calls.length
      await service.openDocument('file:///x.py', 'print("hi")', 'python')

      // Should have sent a notification (didOpen)
      expect(fakeProcess.stdin.write.mock.calls.length).toBeGreaterThan(writesBefore)
      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      const body = JSON.parse(lastWrite.split('\r\n\r\n')[1])
      expect(body.method).toBe('textDocument/didOpen')
      expect(body.params.textDocument.uri).toBe('file:///x.py')
      expect(body.params.textDocument.languageId).toBe('python')
    })

    it('updateDocument sends didChange notification', async () => {
      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      // Open first so the document is tracked
      await service.openDocument('file:///x.py', 'print("hi")', 'python')

      const writesBefore = fakeProcess.stdin.write.mock.calls.length
      service.updateDocument('file:///x.py', 'print("hello")')

      expect(fakeProcess.stdin.write.mock.calls.length).toBeGreaterThan(writesBefore)
      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      const body = JSON.parse(lastWrite.split('\r\n\r\n')[1])
      expect(body.method).toBe('textDocument/didChange')
    })

    it('closeDocument sends didClose notification', async () => {
      const startPromise = service.start()
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length > 0)
      fakeProcess.pushStdout(rpcResponse(1, { capabilities: {} }))
      await vi.waitFor(() => fakeProcess.stdin.write.mock.calls.length >= 2)
      fakeProcess.pushStdout(rpcResponse(2, {}))
      await startPromise

      await service.openDocument('file:///x.py', 'pass', 'python')
      const writesBefore = fakeProcess.stdin.write.mock.calls.length
      service.closeDocument('file:///x.py')

      expect(fakeProcess.stdin.write.mock.calls.length).toBeGreaterThan(writesBefore)
      const lastWrite = fakeProcess.stdin.write.mock.calls.at(-1)?.[0] as string
      const body = JSON.parse(lastWrite.split('\r\n\r\n')[1])
      expect(body.method).toBe('textDocument/didClose')
      expect(body.params.textDocument.uri).toBe('file:///x.py')
    })
  })
})

// ── getLanguageDaemonService singleton ────────────────────────────

describe('getLanguageDaemonService', () => {
  beforeEach(() => {
    resetAllMocks()
    // Reset module-level singleton between tests by cleaning up
    cleanupLanguageDaemon()
  })

  it('returns a LanguageDaemonService instance', () => {
    const svc = getLanguageDaemonService(() => null)
    expect(svc).toBeInstanceOf(LanguageDaemonService)
  })

  it('returns the same instance on repeated calls (singleton)', () => {
    const svc1 = getLanguageDaemonService(() => null)
    const svc2 = getLanguageDaemonService(() => null)
    expect(svc1).toBe(svc2)
  })
})

// ── cleanupLanguageDaemon ──────────────────────────────────────────

describe('cleanupLanguageDaemon', () => {
  it('resolves without error when no daemon has been created', async () => {
    await expect(cleanupLanguageDaemon()).resolves.toBeUndefined()
  })
})
