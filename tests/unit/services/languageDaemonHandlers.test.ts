/**
 * languageDaemonHandlers unit tests
 *
 * Tests IPC handler registration and verify that each channel name is
 * registered with ipcMain.handle / ipcMain.on.  The daemon service itself is
 * fully mocked so no child processes are spawned.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mocks (must be declared before any imports that transitively load them) ──

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
  },
  BrowserWindow: vi.fn(),
  app: {
    getPath: vi.fn(() => '/tmp/test'),
    getVersion: vi.fn(() => '1.0.0'),
    isPackaged: false,
  },
}))

// Mock the daemon service so we never actually spawn a process
const mockDaemon = {
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
  isRunning: vi.fn().mockReturnValue(false),
  openDocument: vi.fn().mockResolvedValue(undefined),
  updateDocument: vi.fn(),
  closeDocument: vi.fn(),
  getCompletions: vi.fn().mockResolvedValue({ isIncomplete: false, items: [] }),
  getDefinition: vi.fn().mockResolvedValue(null),
  getReferences: vi.fn().mockResolvedValue([]),
  getHover: vi.fn().mockResolvedValue(null),
  getDocumentSymbols: vi.fn().mockResolvedValue([]),
  searchSymbols: vi.fn().mockResolvedValue([]),
  getDiagnostics: vi.fn().mockResolvedValue({ kind: 'full', items: [] }),
  prepareRename: vi.fn().mockResolvedValue(null),
  rename: vi.fn().mockResolvedValue(null),
  getRefactorActions: vi.fn().mockResolvedValue([]),
  extractVariable: vi.fn().mockResolvedValue({ success: true }),
  extractMethod: vi.fn().mockResolvedValue({ success: true }),
  canSafeDelete: vi.fn().mockResolvedValue({ canDelete: false }),
  safeDelete: vi.fn().mockResolvedValue({ success: false }),
  getTodoItems: vi.fn().mockResolvedValue([]),
  getAllTodoItems: vi.fn().mockResolvedValue([]),
  getTodoStats: vi.fn().mockResolvedValue({ total: 0, byKind: {} }),
  getUnusedSymbols: vi.fn().mockResolvedValue([]),
  getSemanticTokens: vi.fn().mockResolvedValue({ data: [] }),
  getExternalLspStatus: vi.fn().mockResolvedValue({ servers: [] }),
  sendRequest: vi.fn().mockResolvedValue({}),
}

vi.mock('../../../electron/services/languageDaemonService', () => ({
  getLanguageDaemonService: vi.fn(() => mockDaemon),
  cleanupLanguageDaemon: vi.fn().mockResolvedValue(undefined),
}))

import { ipcMain } from 'electron'
import { registerLanguageDaemonHandlers, cleanupLanguageDaemon } from '../../../electron/services/languageDaemonHandlers'

// ── Helpers ────────────────────────────────────────────────────────────────

/** Collect all channel names registered with ipcMain.handle */
function getHandledChannels(): string[] {
  return (ipcMain.handle as ReturnType<typeof vi.fn>).mock.calls.map(
    (call: unknown[]) => call[0] as string
  )
}

/** Collect all channel names registered with ipcMain.on */
function getOnChannels(): string[] {
  return (ipcMain.on as ReturnType<typeof vi.fn>).mock.calls.map(
    (call: unknown[]) => call[0] as string
  )
}

/** Find and invoke a registered handle callback by channel name */
async function invokeHandler(channel: string, ...args: unknown[]): Promise<unknown> {
  const calls = (ipcMain.handle as ReturnType<typeof vi.fn>).mock.calls
  const found = calls.find((c: unknown[]) => c[0] === channel)
  if (!found) throw new Error(`No handler registered for '${channel}'`)
  const callback = found[1] as (...a: unknown[]) => unknown
  // ipcMain handlers receive (event, ...args); pass null as the event stub
  return callback(null, ...args)
}

/** Find and invoke a registered ipcMain.on callback */
function invokeOnHandler(channel: string, ...args: unknown[]): void {
  const calls = (ipcMain.on as ReturnType<typeof vi.fn>).mock.calls
  const found = calls.find((c: unknown[]) => c[0] === channel)
  if (!found) throw new Error(`No 'on' handler registered for '${channel}'`)
  const callback = found[1] as (...a: unknown[]) => void
  callback(null, ...args)
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('registerLanguageDaemonHandlers', () => {
  const mockGetMainWindow = vi.fn().mockReturnValue(null)

  beforeEach(() => {
    vi.clearAllMocks()
    registerLanguageDaemonHandlers(mockGetMainWindow)
  })

  // ── Handler registration ─────────────────────────────────────────────────

  describe('handler registration', () => {
    it('registers daemon:start with ipcMain.handle', () => {
      expect(getHandledChannels()).toContain('daemon:start')
    })

    it('registers daemon:stop with ipcMain.handle', () => {
      expect(getHandledChannels()).toContain('daemon:stop')
    })

    it('registers daemon:isRunning with ipcMain.handle', () => {
      expect(getHandledChannels()).toContain('daemon:isRunning')
    })

    it('registers daemon:openDocument with ipcMain.handle', () => {
      expect(getHandledChannels()).toContain('daemon:openDocument')
    })

    it('registers daemon:updateDocument with ipcMain.on (fire-and-forget)', () => {
      expect(getOnChannels()).toContain('daemon:updateDocument')
    })

    it('registers daemon:closeDocument with ipcMain.on (fire-and-forget)', () => {
      expect(getOnChannels()).toContain('daemon:closeDocument')
    })

    it('registers all intelligence query handlers', () => {
      const expected = [
        'daemon:completions',
        'daemon:definition',
        'daemon:references',
        'daemon:hover',
        'daemon:documentSymbols',
        'daemon:searchSymbols',
        'daemon:diagnostics',
      ]
      const registered = getHandledChannels()
      for (const channel of expected) {
        expect(registered).toContain(channel)
      }
    })

    it('registers rename handlers', () => {
      const registered = getHandledChannels()
      expect(registered).toContain('daemon:prepareRename')
      expect(registered).toContain('daemon:rename')
    })

    it('registers refactor handlers', () => {
      const registered = getHandledChannels()
      expect(registered).toContain('daemon:getRefactorActions')
      expect(registered).toContain('daemon:extractVariable')
      expect(registered).toContain('daemon:extractMethod')
      expect(registered).toContain('daemon:canSafeDelete')
      expect(registered).toContain('daemon:safeDelete')
    })

    it('registers analysis handlers', () => {
      const registered = getHandledChannels()
      expect(registered).toContain('daemon:getTodoItems')
      expect(registered).toContain('daemon:getAllTodoItems')
      expect(registered).toContain('daemon:getTodoStats')
      expect(registered).toContain('daemon:getUnusedSymbols')
      expect(registered).toContain('daemon:semanticTokens')
    })

    it('registers external LSP control handlers', () => {
      const registered = getHandledChannels()
      expect(registered).toContain('daemon:enableExternalLsp')
      expect(registered).toContain('daemon:disableExternalLsp')
      expect(registered).toContain('daemon:getExternalLspStatus')
    })
  })

  // ── Lifecycle handlers ───────────────────────────────────────────────────

  describe('daemon:start handler', () => {
    it('calls daemon.start() and returns { success: true } on success', async () => {
      mockDaemon.start.mockResolvedValueOnce(undefined)
      const result = await invokeHandler('daemon:start')
      expect(mockDaemon.start).toHaveBeenCalledOnce()
      expect(result).toEqual({ success: true })
    })

    it('returns { success: false, error } when daemon.start() throws', async () => {
      mockDaemon.start.mockRejectedValueOnce(new Error('binary not found'))
      const result = await invokeHandler('daemon:start')
      expect(result).toEqual({ success: false, error: 'binary not found' })
    })
  })

  describe('daemon:stop handler', () => {
    it('calls daemon.stop() and returns { success: true } on success', async () => {
      mockDaemon.stop.mockResolvedValueOnce(undefined)
      const result = await invokeHandler('daemon:stop')
      expect(mockDaemon.stop).toHaveBeenCalledOnce()
      expect(result).toEqual({ success: true })
    })

    it('returns { success: false, error } when daemon.stop() throws', async () => {
      mockDaemon.stop.mockRejectedValueOnce(new Error('already stopped'))
      const result = await invokeHandler('daemon:stop')
      expect(result).toEqual({ success: false, error: 'already stopped' })
    })
  })

  describe('daemon:isRunning handler', () => {
    it('returns false when daemon is not running', () => {
      mockDaemon.isRunning.mockReturnValueOnce(false)
      const result = invokeHandler('daemon:isRunning')
      // synchronous handler — result is the return value, not a promise
      expect(result).toBe(false)
    })

    it('returns true when daemon is running', () => {
      mockDaemon.isRunning.mockReturnValueOnce(true)
      expect(invokeHandler('daemon:isRunning')).toBe(true)
    })
  })

  // ── Document management ──────────────────────────────────────────────────

  describe('daemon:openDocument handler', () => {
    it('calls daemon.openDocument with correct arguments', async () => {
      mockDaemon.openDocument.mockResolvedValueOnce(undefined)
      const result = await invokeHandler('daemon:openDocument', 'file:///foo.ts', 'const x = 1', 'typescript')
      expect(mockDaemon.openDocument).toHaveBeenCalledWith('file:///foo.ts', 'const x = 1', 'typescript')
      expect(result).toEqual({ success: true })
    })

    it('returns { success: false } when openDocument throws', async () => {
      mockDaemon.openDocument.mockRejectedValueOnce(new Error('daemon not started'))
      const result = await invokeHandler('daemon:openDocument', 'file:///foo.ts', '', 'typescript')
      expect(result).toEqual({ success: false, error: 'daemon not started' })
    })
  })

  describe('daemon:updateDocument on-handler', () => {
    it('calls daemon.updateDocument with uri and content', () => {
      invokeOnHandler('daemon:updateDocument', 'file:///bar.ts', 'const y = 2')
      expect(mockDaemon.updateDocument).toHaveBeenCalledWith('file:///bar.ts', 'const y = 2')
    })
  })

  describe('daemon:closeDocument on-handler', () => {
    it('calls daemon.closeDocument with uri', () => {
      invokeOnHandler('daemon:closeDocument', 'file:///bar.ts')
      expect(mockDaemon.closeDocument).toHaveBeenCalledWith('file:///bar.ts')
    })
  })

  // ── Intelligence query handlers ──────────────────────────────────────────

  describe('daemon:completions handler', () => {
    it('returns completions from daemon', async () => {
      const mockItems = { isIncomplete: false, items: [{ label: 'foo' }] }
      mockDaemon.getCompletions.mockResolvedValueOnce(mockItems)
      const result = await invokeHandler('daemon:completions', 'file:///foo.ts', 5, 10)
      expect(mockDaemon.getCompletions).toHaveBeenCalledWith('file:///foo.ts', 5, 10)
      expect(result).toEqual(mockItems)
    })

    it('returns empty list on error', async () => {
      mockDaemon.getCompletions.mockRejectedValueOnce(new Error('oops'))
      const result = await invokeHandler('daemon:completions', 'file:///foo.ts', 0, 0)
      expect(result).toEqual({ isIncomplete: false, items: [] })
    })
  })

  describe('daemon:definition handler', () => {
    it('returns definition location from daemon', async () => {
      const loc = { uri: 'file:///bar.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } } }
      mockDaemon.getDefinition.mockResolvedValueOnce(loc)
      const result = await invokeHandler('daemon:definition', 'file:///foo.ts', 1, 4)
      expect(result).toEqual(loc)
    })

    it('returns null on error', async () => {
      mockDaemon.getDefinition.mockRejectedValueOnce(new Error('fail'))
      const result = await invokeHandler('daemon:definition', 'file:///foo.ts', 0, 0)
      expect(result).toBeNull()
    })
  })

  describe('daemon:hover handler', () => {
    it('returns hover info from daemon', async () => {
      const hover = { contents: { kind: 'markdown', value: '**foo**' } }
      mockDaemon.getHover.mockResolvedValueOnce(hover)
      const result = await invokeHandler('daemon:hover', 'file:///foo.ts', 2, 6)
      expect(result).toEqual(hover)
    })

    it('returns null on error', async () => {
      mockDaemon.getHover.mockRejectedValueOnce(new Error('fail'))
      expect(await invokeHandler('daemon:hover', 'file:///foo.ts', 0, 0)).toBeNull()
    })
  })

  describe('daemon:diagnostics handler', () => {
    it('returns diagnostics from daemon', async () => {
      const diag = { kind: 'full', items: [{ message: 'error', severity: 1 }] }
      mockDaemon.getDiagnostics.mockResolvedValueOnce(diag)
      const result = await invokeHandler('daemon:diagnostics', 'file:///foo.ts')
      expect(result).toEqual(diag)
    })

    it('returns empty result on error', async () => {
      mockDaemon.getDiagnostics.mockRejectedValueOnce(new Error('fail'))
      expect(await invokeHandler('daemon:diagnostics', 'file:///foo.ts')).toEqual({ kind: 'full', items: [] })
    })
  })

  // ── Refactor handlers ────────────────────────────────────────────────────

  describe('daemon:extractVariable handler', () => {
    it('passes all range arguments and variable name to daemon', async () => {
      mockDaemon.extractVariable.mockResolvedValueOnce({ success: true, edits: [] })
      await invokeHandler('daemon:extractVariable', 'file:///foo.ts', 1, 2, 3, 4, 'myVar')
      expect(mockDaemon.extractVariable).toHaveBeenCalledWith('file:///foo.ts', 1, 2, 3, 4, 'myVar')
    })

    it('returns error payload on failure', async () => {
      mockDaemon.extractVariable.mockRejectedValueOnce(new Error('cannot extract'))
      const result = await invokeHandler('daemon:extractVariable', 'file:///foo.ts', 0, 0, 0, 5, 'x')
      expect(result).toEqual({ success: false, error: 'cannot extract' })
    })
  })

  // ── External LSP handlers ────────────────────────────────────────────────

  describe('daemon:enableExternalLsp handler', () => {
    it('calls sendRequest with enabled:true', async () => {
      mockDaemon.sendRequest.mockResolvedValueOnce({ language: 'python', enabled: true, running: true })
      const result = await invokeHandler('daemon:enableExternalLsp', 'python')
      expect(mockDaemon.sendRequest).toHaveBeenCalledWith(
        'logos/setExternalLspEnabled',
        { language: 'python', enabled: true }
      )
      expect(result).toEqual({ language: 'python', enabled: true, running: true })
    })

    it('returns disabled fallback on error', async () => {
      mockDaemon.sendRequest.mockRejectedValueOnce(new Error('fail'))
      const result = await invokeHandler('daemon:enableExternalLsp', 'python') as { enabled: boolean }
      expect(result).toMatchObject({ language: 'python', enabled: false, running: false })
    })
  })

  describe('daemon:disableExternalLsp handler', () => {
    it('calls sendRequest with enabled:false', async () => {
      mockDaemon.sendRequest.mockResolvedValueOnce({ language: 'python', enabled: false, running: false })
      await invokeHandler('daemon:disableExternalLsp', 'python')
      expect(mockDaemon.sendRequest).toHaveBeenCalledWith(
        'logos/setExternalLspEnabled',
        { language: 'python', enabled: false }
      )
    })
  })

  // ── Re-exported cleanupLanguageDaemon ───────────────────────────────────

  describe('cleanupLanguageDaemon export', () => {
    it('is exported and callable', () => {
      expect(typeof cleanupLanguageDaemon).toBe('function')
    })
  })
})
