/**
 * AdapterManager unit tests — venv Python detection and Chrome workspace detection
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../../../../electron/services/debug/transports/stdioTransport', () => ({
  // Use vi.fn() without an arrow function implementation so 'new StdioTransport()' works
  StdioTransport: vi.fn()
}))

vi.mock('../../../../electron/services/debug/transports/socketTransport', () => ({
  SocketTransport: vi.fn().mockImplementation(() => ({}))
}))

vi.mock('../../../../electron/services/debug/transports/sshTransport', () => ({
  SSHTransport: vi.fn().mockImplementation(() => ({}))
}))

vi.mock('fs', () => {
  return {
    default: {
      promises: {
        readFile: vi.fn(),
        readdir: vi.fn(),
        access: vi.fn(),
        mkdir: vi.fn()
      },
      constants: { X_OK: 1, R_OK: 4 }
    },
    promises: {
      readFile: vi.fn(),
      readdir: vi.fn(),
      access: vi.fn(),
      mkdir: vi.fn()
    },
    constants: { X_OK: 1, R_OK: 4 }
  }
})

import * as fs from 'fs'
import { AdapterManager } from '../../../../electron/services/debug/adapters/adapterManager'

const fsMock = fs.promises as unknown as {
  readFile: ReturnType<typeof vi.fn>
  readdir: ReturnType<typeof vi.fn>
  access: ReturnType<typeof vi.fn>
  mkdir: ReturnType<typeof vi.fn>
}

describe('AdapterManager - findVenvPython', () => {
  let manager: AdapterManager

  beforeEach(() => {
    vi.clearAllMocks()
    manager = new AdapterManager()
  })

  // findVenvPython is a private method; we access it via a type cast to avoid
  // adding a test-only public API on the production class.
  const findVenvPython = (m: AdapterManager, w: string) =>
    (m as unknown as { findVenvPython: (w: string) => Promise<string | null> }).findVenvPython(w)

  it('returns the venv python3 path when .venv/bin/python3 is accessible', async () => {
    fsMock.access.mockImplementation(async (filePath: string) => {
      if (filePath.includes('.venv') && filePath.includes('python3')) return
      throw new Error('not found')
    })

    const result = await findVenvPython(manager, '/workspace')

    expect(result).toMatch(/\.venv/)
    expect(result).toMatch(/python3/)
  })

  it('falls back to venv/bin/python3 when .venv is absent', async () => {
    fsMock.access.mockImplementation(async (filePath: string) => {
      if (filePath.includes('/venv/') && filePath.endsWith('python3')) return
      throw new Error('not found')
    })

    const result = await findVenvPython(manager, '/workspace')

    expect(result).toMatch(/\/venv\//)
    expect(result).toMatch(/python3/)
  })

  it('returns null when no venv or pyenv is found', async () => {
    fsMock.access.mockRejectedValue(new Error('not found'))

    const result = await findVenvPython(manager, '/workspace')

    expect(result).toBeNull()
  })

  it('falls back to pyenv python shim when venvs are absent but python shim exists', async () => {
    fsMock.access.mockImplementation(async (filePath: string) => {
      // Only the pyenv python (not python3) shim is present
      if (filePath.includes('shims') && filePath.endsWith('python')) return
      throw new Error('not found')
    })

    const result = await findVenvPython(manager, '/workspace')

    expect(result).toContain('shims')
    expect(result).toMatch(/python$/)
  })
})

describe('AdapterManager - detectDebuggers Chrome detection', () => {
  let manager: AdapterManager

  beforeEach(() => {
    vi.clearAllMocks()
    manager = new AdapterManager()
  })

  it('detects Chrome from index.html at workspace root with medium confidence', async () => {
    fsMock.readdir.mockResolvedValue(['index.html', 'styles.css'])
    fsMock.readFile.mockRejectedValue(new Error('not found'))

    const detected = await manager.detectDebuggers('/workspace')

    const chromeEntry = detected.find(d => d.type === 'chrome')
    expect(chromeEntry).toBeDefined()
    expect(chromeEntry?.confidence).toBe('medium')
  })

  it('detects Chrome from Vite script in package.json', async () => {
    fsMock.readdir.mockResolvedValue(['package.json', 'src'])
    fsMock.readFile.mockImplementation(async (filePath: string) => {
      if (typeof filePath === 'string' && filePath.includes('package.json')) {
        return JSON.stringify({
          scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' }
        })
      }
      throw new Error('not found')
    })

    const detected = await manager.detectDebuggers('/workspace')

    const chromeEntry = detected.find(d => d.type === 'chrome')
    expect(chromeEntry).toBeDefined()
    expect(chromeEntry?.confidence).toBe('high')
    expect(chromeEntry?.reason).toContain('frontend')
  })

  it('detects Chrome from react-scripts (CRA) in package.json', async () => {
    fsMock.readdir.mockResolvedValue(['package.json', 'public'])
    fsMock.readFile.mockImplementation(async (filePath: string) => {
      if (typeof filePath === 'string' && filePath.includes('package.json')) {
        return JSON.stringify({
          scripts: { start: 'react-scripts start', build: 'react-scripts build' }
        })
      }
      throw new Error('not found')
    })

    const detected = await manager.detectDebuggers('/workspace')

    const chromeEntry = detected.find(d => d.type === 'chrome')
    expect(chromeEntry).toBeDefined()
    expect(chromeEntry?.confidence).toBe('high')
  })

  it('does not add duplicate chrome entries', async () => {
    fsMock.readdir.mockResolvedValue(['package.json', 'index.html'])
    fsMock.readFile.mockImplementation(async (filePath: string) => {
      if (typeof filePath === 'string' && filePath.includes('package.json')) {
        return JSON.stringify({
          scripts: { dev: 'vite' }
        })
      }
      throw new Error('not found')
    })

    const detected = await manager.detectDebuggers('/workspace')

    const chromeEntries = detected.filter(d => d.type === 'chrome')
    expect(chromeEntries.length).toBe(1)
  })

  it('does not detect Chrome when no frontend indicators are present', async () => {
    fsMock.readdir.mockResolvedValue(['main.go', 'go.mod'])
    fsMock.readFile.mockRejectedValue(new Error('not found'))

    const detected = await manager.detectDebuggers('/workspace')

    const chromeEntry = detected.find(d => d.type === 'chrome')
    expect(chromeEntry).toBeUndefined()
  })
})

vi.mock('child_process', () => {
  const execFileFn = vi.fn()
  return {
    default: { execFile: execFileFn, spawn: vi.fn() },
    execFile: execFileFn,
    spawn: vi.fn()
  }
})

import { execFile } from 'child_process'

const execFileMock = execFile as unknown as ReturnType<typeof vi.fn>

describe('AdapterManager - createTransport venv integration', () => {
  let manager: AdapterManager

  beforeEach(() => {
    vi.clearAllMocks()
    manager = new AdapterManager()
  })

  it('returns a StdioTransport using venv Python when .venv/bin/python3 exists and debugpy is importable', async () => {
    const { StdioTransport } = await import('../../../../electron/services/debug/transports/stdioTransport')

    // .venv/bin/python3 is accessible
    fsMock.access.mockImplementation(async (filePath: string) => {
      if (filePath.includes('.venv') && filePath.includes('python3')) return
      throw new Error('not found')
    })

    // execFile('...python3', ['-c', 'import debugpy'], cb) succeeds
    execFileMock.mockImplementation((_bin: string, _args: string[], cb: (err: null, stdout: string, stderr: string) => void) => {
      cb(null, '', '')
    })

    const transport = await manager.createTransport('python', '/workspace')

    expect(transport).toBeDefined()
    expect(StdioTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        adapterArgs: ['-m', 'debugpy.adapter'],
        cwd: '/workspace'
      })
    )
    const callArg = (StdioTransport as ReturnType<typeof vi.fn>).mock.calls[0][0] as { adapterPath: string }
    expect(callArg.adapterPath).toMatch(/\.venv/)
    expect(callArg.adapterPath).toMatch(/python3/)
  })

  it('caches the venv Python probe and does not re-scan on a second createTransport call', async () => {
    fsMock.access.mockImplementation(async (filePath: string) => {
      if (filePath.includes('.venv') && filePath.includes('python3')) return
      throw new Error('not found')
    })
    execFileMock.mockImplementation((_bin: string, _args: string[], cb: (err: null, stdout: string, stderr: string) => void) => {
      cb(null, '', '')
    })

    await manager.createTransport('python', '/workspace')
    const accessCallsAfterFirst = fsMock.access.mock.calls.length

    await manager.createTransport('python', '/workspace')

    // fs.access() should not have been called again for the venv directory scan
    expect(fsMock.access.mock.calls.length).toBe(accessCallsAfterFirst)
  })
})
