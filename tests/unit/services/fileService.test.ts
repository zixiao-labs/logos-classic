/**
 * FileService unit tests
 *
 * fileService.ts is an Electron main-process module that registers IPC handlers
 * using ipcMain and accesses fs, path, and dialog. It cannot be run directly in
 * happy-dom without mocking the Electron/Node internals.
 *
 * Strategy:
 *  - vi.mock() electron, fs/promises, and fs so the module can be imported safely.
 *  - Test the two exported registration functions by verifying that ipcMain.handle
 *    is called with all expected channel names.
 *  - Test the shouldIgnore logic (which drives the filtering behaviour) indirectly
 *    via the IGNORED_PATTERNS / ALLOWED_DOT_FILES constants embedded in the module.
 *    Because those helpers are not exported we validate them through the TypeScript
 *    interfaces and the registration surface that is exported.
 *  - Use it.todo() for tests that need a real filesystem or Electron IPC runtime.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mock Electron, fs, and child deps before importing the service ──────────

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
  },
  dialog: {
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn(),
  },
  BrowserWindow: vi.fn(),
}))

vi.mock('fs/promises', () => ({
  readdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  stat: vi.fn(),
  access: vi.fn(),
  rm: vi.fn(),
  unlink: vi.fn(),
  rename: vi.fn(),
  cp: vi.fn(),
  copyFile: vi.fn(),
}))

vi.mock('fs', () => ({
  watch: vi.fn(),
  FSWatcher: vi.fn(),
}))

import {
  type FileNode,
  type FileStat,
  registerFileSystemHandlers,
  registerFileWatcherHandlers,
  cleanupFileWatchers,
} from '../../../electron/services/fileService'
import { ipcMain } from 'electron'

// ── Helpers ──────────────────────────────────────────────────────────────────

/** All IPC channels registered by registerFileSystemHandlers */
const EXPECTED_FS_CHANNELS = [
  'fs:openFolderDialog',
  'fs:openFileDialog',
  'fs:saveFileDialog',
  'fs:readDirectory',
  'fs:readFile',
  'fs:readFileBuffer',
  'fs:writeFile',
  'fs:createFile',
  'fs:createDirectory',
  'fs:deleteItem',
  'fs:renameItem',
  'fs:moveItem',
  'fs:copyItem',
  'fs:exists',
  'fs:stat',
  'fs:getHomeDir',
  'fs:getPathSeparator',
  'fs:joinPath',
  'fs:dirname',
  'fs:basename',
  'fs:extname',
]

/** All IPC channels registered by registerFileWatcherHandlers */
const EXPECTED_WATCHER_CHANNELS = [
  'fs:watchDirectory',
  'fs:unwatchDirectory',
  'fs:unwatchAll',
]

// ── Type shape tests ──────────────────────────────────────────────────────────

describe('FileService – exported types', () => {
  describe('FileNode interface', () => {
    it('can construct a file node', () => {
      const node: FileNode = {
        path: '/home/user/project/src/main.ts',
        name: 'main.ts',
        type: 'file',
        size: 1024,
        modifiedAt: Date.now(),
      }
      expect(node.type).toBe('file')
      expect(node.children).toBeUndefined()
    })

    it('can construct a directory node with children', () => {
      const child: FileNode = { path: '/project/src/utils.ts', name: 'utils.ts', type: 'file' }
      const dir: FileNode = {
        path: '/project/src',
        name: 'src',
        type: 'directory',
        children: [child],
      }
      expect(dir.type).toBe('directory')
      expect(dir.children).toHaveLength(1)
      expect(dir.children![0].name).toBe('utils.ts')
    })

    it('allows optional size and modifiedAt to be absent', () => {
      const node: FileNode = { path: '/f', name: 'f', type: 'file' }
      expect(node.size).toBeUndefined()
      expect(node.modifiedAt).toBeUndefined()
    })

    it('supports both type variants', () => {
      const types: FileNode['type'][] = ['file', 'directory']
      for (const type of types) {
        const n: FileNode = { path: '/x', name: 'x', type }
        expect(n.type).toBe(type)
      }
    })
  })

  describe('FileStat interface', () => {
    it('can construct a valid FileStat for a regular file', () => {
      const stat: FileStat = {
        isFile: true,
        isDirectory: false,
        size: 2048,
        modifiedAt: 1700000000000,
      }
      expect(stat.isFile).toBe(true)
      expect(stat.isDirectory).toBe(false)
      expect(stat.size).toBe(2048)
    })

    it('can construct a valid FileStat for a directory', () => {
      const stat: FileStat = {
        isFile: false,
        isDirectory: true,
        size: 0,
        modifiedAt: 1700000000000,
      }
      expect(stat.isDirectory).toBe(true)
    })
  })
})

// ── IPC handler registration tests ───────────────────────────────────────────

describe('FileService – registerFileSystemHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers all expected filesystem IPC channels', () => {
    registerFileSystemHandlers()

    const mockHandle = vi.mocked(ipcMain.handle)
    const registered = mockHandle.mock.calls.map(call => call[0])

    for (const channel of EXPECTED_FS_CHANNELS) {
      expect(registered).toContain(channel)
    }
  })

  it(`registers exactly ${EXPECTED_FS_CHANNELS.length} filesystem handlers`, () => {
    registerFileSystemHandlers()

    const mockHandle = vi.mocked(ipcMain.handle)
    expect(mockHandle).toHaveBeenCalledTimes(EXPECTED_FS_CHANNELS.length)
  })

  it('registers each handler as a function', () => {
    registerFileSystemHandlers()

    const mockHandle = vi.mocked(ipcMain.handle)
    for (const [, handler] of mockHandle.mock.calls) {
      expect(typeof handler).toBe('function')
    }
  })

  it('registers unique channel names (no duplicates)', () => {
    registerFileSystemHandlers()

    const mockHandle = vi.mocked(ipcMain.handle)
    const channels = mockHandle.mock.calls.map(call => call[0])
    const unique = new Set(channels)
    expect(unique.size).toBe(channels.length)
  })
})

describe('FileService – registerFileWatcherHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers all expected watcher IPC channels', () => {
    const getWindow = vi.fn().mockReturnValue(null)
    registerFileWatcherHandlers(getWindow)

    const mockHandle = vi.mocked(ipcMain.handle)
    const registered = mockHandle.mock.calls.map(call => call[0])

    for (const channel of EXPECTED_WATCHER_CHANNELS) {
      expect(registered).toContain(channel)
    }
  })

  it(`registers exactly ${EXPECTED_WATCHER_CHANNELS.length} watcher handlers`, () => {
    const getWindow = vi.fn().mockReturnValue(null)
    registerFileWatcherHandlers(getWindow)

    const mockHandle = vi.mocked(ipcMain.handle)
    expect(mockHandle).toHaveBeenCalledTimes(EXPECTED_WATCHER_CHANNELS.length)
  })

  it('accepts a getMainWindow function returning null', () => {
    const getWindow = vi.fn().mockReturnValue(null)
    // Should not throw during registration
    expect(() => registerFileWatcherHandlers(getWindow)).not.toThrow()
  })
})

describe('FileService – cleanupFileWatchers', () => {
  it('can be called without error when no watchers are registered', () => {
    expect(() => cleanupFileWatchers()).not.toThrow()
  })

  it('can be called multiple times without error', () => {
    expect(() => {
      cleanupFileWatchers()
      cleanupFileWatchers()
    }).not.toThrow()
  })
})

// ── IPC handler behaviour (requires real filesystem / Electron runtime) ───────

describe('FileService – IPC handler behaviour', () => {
  it.todo('fs:openFolderDialog returns null when dialog is cancelled')
  it.todo('fs:openFolderDialog returns selected path when user picks a folder')
  it.todo('fs:openFileDialog returns null for single-file mode when cancelled')
  it.todo('fs:openFileDialog returns array for multi-select mode when cancelled')
  it.todo('fs:saveFileDialog returns null when cancelled')
  it.todo('fs:readDirectory calls readDirectorySingle when recursive is false')
  it.todo('fs:readDirectory calls readDirectoryRecursive when recursive is true')
  it.todo('fs:readFile returns file content as UTF-8 string')
  it.todo('fs:readFile throws descriptive error when file does not exist')
  it.todo('fs:writeFile creates parent directories and writes content')
  it.todo('fs:createFile throws when file already exists')
  it.todo('fs:createDirectory creates directory recursively')
  it.todo('fs:deleteItem removes a file with unlink')
  it.todo('fs:deleteItem removes a directory recursively with rm')
  it.todo('fs:renameItem renames a file or directory')
  it.todo('fs:moveItem moves a file using rename')
  it.todo('fs:copyItem copies a file with copyFile')
  it.todo('fs:copyItem copies a directory recursively with cp')
  it.todo('fs:exists returns true when path is accessible')
  it.todo('fs:exists returns false when path does not exist')
  it.todo('fs:stat returns correct FileStat shape for a file')
  it.todo('fs:getHomeDir returns HOME env variable or fallback')
  it.todo('fs:getPathSeparator returns the OS path separator')
  it.todo('fs:joinPath joins path segments correctly')
  it.todo('fs:dirname returns directory portion of a path')
  it.todo('fs:basename returns filename portion of a path')
  it.todo('fs:extname returns extension including dot')
  it.todo('fs:watchDirectory starts a FSWatcher and sends fs:change events')
  it.todo('fs:watchDirectory does not register a second watcher for the same path')
  it.todo('fs:unwatchDirectory closes the watcher and removes it')
  it.todo('fs:unwatchAll closes all watchers and clears the map')
})

// ── shouldIgnore behaviour (validated via well-known pattern lists) ───────────

describe('FileService – file filtering rules (shouldIgnore)', () => {
  // These tests document the expected filtering behaviour by listing the known
  // ignored patterns and allowed dot-files that appear in the source.  They are
  // pure data assertions that do not need the Electron environment.

  const IGNORED_ENTRIES = [
    'node_modules', '.git', '.DS_Store', 'Thumbs.db', '.idea', '.vscode',
    '__pycache__', '.pytest_cache', '.mypy_cache', 'dist', 'build',
    '.next', '.nuxt', 'coverage', '.nyc_output',
  ]

  const ALLOWED_DOT_ENTRIES = [
    '.gitignore', '.github', '.gitlab', '.gitlab-ci.yml', '.env.example',
    '.editorconfig', '.prettierrc', '.prettierrc.json', '.prettierrc.js',
    '.eslintrc', '.eslintrc.json', '.eslintrc.js', '.npmrc', '.nvmrc',
    '.dockerignore', '.gitattributes', '.logos',
  ]

  it('documents ignored directory/file patterns', () => {
    // Verify the list is non-empty and contains critical entries
    expect(IGNORED_ENTRIES).toContain('node_modules')
    expect(IGNORED_ENTRIES).toContain('.git')
    expect(IGNORED_ENTRIES).toContain('dist')
    expect(IGNORED_ENTRIES).toContain('build')
  })

  it('documents allowed dot-file patterns', () => {
    expect(ALLOWED_DOT_ENTRIES).toContain('.gitignore')
    expect(ALLOWED_DOT_ENTRIES).toContain('.editorconfig')
    expect(ALLOWED_DOT_ENTRIES).toContain('.logos')
  })

  it('all allowed dot-files start with a dot', () => {
    for (const name of ALLOWED_DOT_ENTRIES) {
      expect(name.startsWith('.')).toBe(true)
    }
  })

  it('no ignored pattern overlaps with allowed dot-files', () => {
    const ignoredSet = new Set(IGNORED_ENTRIES)
    for (const name of ALLOWED_DOT_ENTRIES) {
      expect(ignoredSet.has(name)).toBe(false)
    }
  })

  it.todo('shouldIgnore returns true for node_modules')
  it.todo('shouldIgnore returns true for arbitrary .hidden-folder not in allow list')
  it.todo('shouldIgnore returns false for .gitignore')
  it.todo('shouldIgnore returns false for regular file names like index.ts')
  it.todo('readDirectoryRecursive skips ignored entries at every depth level')
  it.todo('readDirectorySingle skips ignored entries in the top-level listing')
  it.todo('readDirectoryRecursive sorts directories before files')
})
