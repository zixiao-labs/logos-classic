/**
 * AdapterManager unit tests — venv Python detection and Chrome workspace detection
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../../../../electron/services/debug/transports/stdioTransport', () => ({
  StdioTransport: vi.fn().mockImplementation(() => ({}))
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

  it('returns the venv python3 path when .venv/bin/python3 is accessible', async () => {
    fsMock.access.mockImplementation(async (filePath: string) => {
      if (filePath.includes('.venv') && filePath.includes('python3')) return
      throw new Error('not found')
    })

    const result = await (manager as unknown as { findVenvPython: (w: string) => Promise<string | null> })
      .findVenvPython('/workspace')

    expect(result).toMatch(/\.venv/)
    expect(result).toMatch(/python3/)
  })

  it('falls back to venv/bin/python3 when .venv is absent', async () => {
    fsMock.access.mockImplementation(async (filePath: string) => {
      if (filePath.includes('/venv/') && filePath.endsWith('python3')) return
      throw new Error('not found')
    })

    const result = await (manager as unknown as { findVenvPython: (w: string) => Promise<string | null> })
      .findVenvPython('/workspace')

    expect(result).toMatch(/\/venv\//)
    expect(result).toMatch(/python3/)
  })

  it('returns null when no venv or pyenv is found', async () => {
    fsMock.access.mockRejectedValue(new Error('not found'))

    const result = await (manager as unknown as { findVenvPython: (w: string) => Promise<string | null> })
      .findVenvPython('/workspace')

    expect(result).toBeNull()
  })
})

describe('AdapterManager - detectDebuggers Chrome detection', () => {
  let manager: AdapterManager

  beforeEach(() => {
    vi.clearAllMocks()
    manager = new AdapterManager()
  })

  it('detects Chrome from index.html at workspace root', async () => {
    fsMock.readdir.mockResolvedValue(['index.html', 'styles.css'])
    fsMock.readFile.mockRejectedValue(new Error('not found'))

    const detected = await manager.detectDebuggers('/workspace')

    const chromeEntry = detected.find(d => d.type === 'chrome')
    expect(chromeEntry).toBeDefined()
    expect(chromeEntry?.confidence).toBe('high')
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
