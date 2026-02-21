/**
 * Extension Host Phase 2 API unit tests
 *
 * Tests for workspace.findFiles, workspace.applyEdit, workspace.getWorkspaceFolder,
 * workspace.asRelativePath, and window.createTextEditorDecorationType.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockReaddir, mockRequestMain } = vi.hoisted(() => ({
  mockReaddir: vi.fn(),
  mockRequestMain: vi.fn()
}))

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>
  const promises = {
    ...(actual.promises as Record<string, unknown>),
    readdir: mockReaddir
  }
  return {
    ...actual,
    default: { ...actual, promises },
    promises
  }
})

import {
  workspace,
  window as vscodeWindow,
  Uri,
  WorkspaceEdit,
  Position,
  Range,
  __internalSetMainBridge,
  __internalUpdateWorkspace
} from '../../../electron/extension-host/vscode-api-stub'

describe('workspace.findFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    __internalUpdateWorkspace('/workspace')
  })

  it('returns empty array when no workspace root is set', async () => {
    __internalUpdateWorkspace(null)
    const result = await workspace.findFiles('**/*.ts')
    expect(result).toEqual([])
  })

  it('returns matching files from workspace', async () => {
    mockReaddir.mockImplementation(async (dir: string, _opts?: unknown) => {
      if (dir === '/workspace') {
        return [
          { name: 'src', isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false },
          { name: 'README.md', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }
        ]
      }
      if (dir === '/workspace/src') {
        return [
          { name: 'index.ts', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false },
          { name: 'app.js', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }
        ]
      }
      return []
    })

    const result = await workspace.findFiles('**/*.ts')
    expect(result).toHaveLength(1)
    expect(result[0].fsPath).toBe('/workspace/src/index.ts')
  })

  it('respects maxResults limit', async () => {
    const files = Array.from({ length: 20 }, (_, i) => ({
      name: `file${i}.ts`,
      isFile: () => true,
      isDirectory: () => false,
      isSymbolicLink: () => false
    }))
    mockReaddir.mockResolvedValue(files)

    const result = await workspace.findFiles('**/*.ts', null, 5)
    expect(result.length).toBeLessThanOrEqual(5)
  })

  it('skips node_modules and .git directories', async () => {
    mockReaddir.mockImplementation(async (dir: string, _opts?: unknown) => {
      if (dir === '/workspace') {
        return [
          { name: 'node_modules', isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false },
          { name: '.git', isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false },
          { name: 'index.ts', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }
        ]
      }
      return []
    })

    const result = await workspace.findFiles('**/*.ts')
    expect(result).toHaveLength(1)
    expect(result[0].fsPath).toBe('/workspace/index.ts')
  })

  it('respects exclude pattern', async () => {
    mockReaddir.mockImplementation(async (dir: string, _opts?: unknown) => {
      if (dir === '/workspace') {
        return [
          { name: 'foo.ts', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false },
          { name: 'bar.ts', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }
        ]
      }
      return []
    })

    const result = await workspace.findFiles('**/*.ts', '**/bar.ts')
    expect(result).toHaveLength(1)
    expect(result[0].fsPath).toBe('/workspace/foo.ts')
  })
})

describe('workspace.getWorkspaceFolder', () => {
  beforeEach(() => {
    __internalUpdateWorkspace('/workspace')
  })

  it('returns the workspace folder for a file inside it', () => {
    const uri = Uri.file('/workspace/src/index.ts')
    const folder = workspace.getWorkspaceFolder(uri)
    expect(folder).toBeDefined()
    expect(folder?.uri.fsPath).toBe('/workspace')
  })

  it('returns undefined for a file outside the workspace', () => {
    const uri = Uri.file('/other/file.ts')
    const folder = workspace.getWorkspaceFolder(uri)
    expect(folder).toBeUndefined()
  })

  it('returns undefined when no workspace folders exist', () => {
    __internalUpdateWorkspace(null)
    const uri = Uri.file('/workspace/file.ts')
    const folder = workspace.getWorkspaceFolder(uri)
    expect(folder).toBeUndefined()
  })
})

describe('workspace.asRelativePath', () => {
  beforeEach(() => {
    __internalUpdateWorkspace('/workspace')
  })

  it('converts absolute path to relative', () => {
    const rel = workspace.asRelativePath('/workspace/src/index.ts')
    expect(rel).toBe('src/index.ts')
  })

  it('returns absolute path when outside workspace', () => {
    const rel = workspace.asRelativePath('/other/file.ts')
    expect(rel).toBe('/other/file.ts')
  })

  it('accepts Uri objects', () => {
    const uri = Uri.file('/workspace/README.md')
    const rel = workspace.asRelativePath(uri)
    expect(rel).toBe('README.md')
  })
})

describe('workspace.saveAll', () => {
  it('resolves to true', async () => {
    const result = await workspace.saveAll()
    expect(result).toBe(true)
  })
})

describe('workspace.applyEdit', () => {
  beforeEach(() => {
    __internalSetMainBridge({
      request: mockRequestMain,
      notify: vi.fn()
    })
    mockRequestMain.mockResolvedValue(true)
  })

  it('sends serialized edit to main via uiRequest', async () => {
    const edit = new WorkspaceEdit()
    const uri = Uri.file('/workspace/src/index.ts')
    edit.replace(uri, new Range(new Position(0, 0), new Position(0, 5)), 'hello')

    const result = await workspace.applyEdit(edit)

    expect(mockRequestMain).toHaveBeenCalledWith('uiRequest', expect.objectContaining({
      uiType: 'applyEdit',
      payload: expect.objectContaining({
        edit: expect.objectContaining({
          edits: expect.arrayContaining([
            expect.objectContaining({
              uri: uri.toString(),
              edits: expect.arrayContaining([
                expect.objectContaining({ newText: 'hello' })
              ])
            })
          ])
        })
      })
    }))
    expect(result).toBe(true)
  })

  it('returns false on error', async () => {
    mockRequestMain.mockRejectedValue(new Error('IPC error'))
    const edit = new WorkspaceEdit()
    const result = await workspace.applyEdit(edit)
    expect(result).toBe(false)
  })
})

describe('workspace.isTrusted', () => {
  it('defaults to true', () => {
    expect(workspace.isTrusted).toBe(true)
  })
})

describe('window.createTextEditorDecorationType', () => {
  it('returns a decoration type with a key', () => {
    const decoration = vscodeWindow.createTextEditorDecorationType({})
    expect(decoration).toBeDefined()
    expect(typeof decoration.key).toBe('string')
    expect(decoration.key.length).toBeGreaterThan(0)
  })

  it('dispose does not throw', () => {
    const decoration = vscodeWindow.createTextEditorDecorationType({ backgroundColor: 'red' })
    expect(() => decoration.dispose()).not.toThrow()
  })
})

describe('window.terminals and terminal events', () => {
  it('terminals array exists', () => {
    expect(Array.isArray(vscodeWindow.terminals)).toBe(true)
  })

  it('onDidOpenTerminal is an event', () => {
    expect(typeof vscodeWindow.onDidOpenTerminal).toBe('function')
  })

  it('onDidCloseTerminal is an event', () => {
    expect(typeof vscodeWindow.onDidCloseTerminal).toBe('function')
  })
})
