/**
 * LSP Detection Service 单元测试
 * 测试 manifest 检测和 PATH 扫描逻辑
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock Node.js modules
vi.mock('fs', () => ({
  existsSync: vi.fn(),
}))
vi.mock('os', () => ({
  platform: vi.fn(() => 'darwin'),
}))

import * as fs from 'fs'
import {
  findCommandInPath,
  detectProjectLanguages,
  detectInstalledServers,
} from '../../../electron/services/lspDetection'

const mockExistsSync = vi.mocked(fs.existsSync)

describe('findCommandInPath', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.PATH = '/usr/local/bin:/usr/bin:/bin'
  })

  it('should find command in PATH', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      return p === '/usr/local/bin/rust-analyzer'
    })

    const result = findCommandInPath('rust-analyzer')
    expect(result).toBe('/usr/local/bin/rust-analyzer')
  })

  it('should return null when command not found', () => {
    mockExistsSync.mockReturnValue(false)

    const result = findCommandInPath('nonexistent-tool')
    expect(result).toBeNull()
  })

  it('should accept absolute path directly', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      return p === '/opt/custom/bin/gopls'
    })

    const result = findCommandInPath('/opt/custom/bin/gopls')
    expect(result).toBe('/opt/custom/bin/gopls')
  })

  it('should check all PATH directories', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      return p === '/bin/clangd'
    })

    const result = findCommandInPath('clangd')
    expect(result).toBe('/bin/clangd')
  })
})

describe('detectProjectLanguages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.PATH = '/usr/local/bin:/usr/bin'
  })

  it('should detect Rust project with Cargo.toml', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      if (s === '/project/Cargo.toml') return true
      if (s === '/usr/local/bin/rust-analyzer') return true
      return false
    })

    const result = detectProjectLanguages('/project')
    expect(result.detectedLanguages).toHaveLength(1)
    expect(result.detectedLanguages[0]).toEqual({
      languageId: 'rust',
      serverName: 'rust-analyzer',
      isInstalled: true,
      binaryPath: '/usr/local/bin/rust-analyzer',
    })
  })

  it('should detect Python project with pyproject.toml', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      if (s === '/project/pyproject.toml') return true
      if (s === '/usr/local/bin/pyright-langserver') return true
      return false
    })

    const result = detectProjectLanguages('/project')
    expect(result.detectedLanguages).toHaveLength(1)
    expect(result.detectedLanguages[0].languageId).toBe('python')
    expect(result.detectedLanguages[0].isInstalled).toBe(true)
  })

  it('should detect Go project with go.mod', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      if (s === '/project/go.mod') return true
      return false
    })

    const result = detectProjectLanguages('/project')
    expect(result.detectedLanguages).toHaveLength(1)
    expect(result.detectedLanguages[0].languageId).toBe('go')
    expect(result.detectedLanguages[0].isInstalled).toBe(false)
    expect(result.detectedLanguages[0].binaryPath).toBeNull()
  })

  it('should detect multiple languages in polyglot project', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      return s === '/project/Cargo.toml' || s === '/project/go.mod'
    })

    const result = detectProjectLanguages('/project')
    expect(result.detectedLanguages).toHaveLength(2)
    const langs = result.detectedLanguages.map(d => d.languageId)
    expect(langs).toContain('rust')
    expect(langs).toContain('go')
  })

  it('should return empty when no manifest files found', () => {
    mockExistsSync.mockReturnValue(false)

    const result = detectProjectLanguages('/empty-project')
    expect(result.detectedLanguages).toHaveLength(0)
  })

  it('should not duplicate languages with multiple manifest files', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      // Python has multiple manifest patterns — only one entry should be created
      return s === '/project/pyproject.toml' || s === '/project/setup.py'
    })

    const result = detectProjectLanguages('/project')
    const pythonEntries = result.detectedLanguages.filter(d => d.languageId === 'python')
    expect(pythonEntries).toHaveLength(1)
  })
})

describe('detectInstalledServers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.PATH = '/usr/local/bin:/usr/bin'
  })

  it('should check all preconfigured servers', () => {
    mockExistsSync.mockReturnValue(false)

    const result = detectInstalledServers()
    expect(result.length).toBeGreaterThanOrEqual(5)
    const langs = result.map(s => s.languageId)
    expect(langs).toContain('rust')
    expect(langs).toContain('python')
    expect(langs).toContain('go')
    expect(langs).toContain('c')
    expect(langs).toContain('java')
  })

  it('should mark installed servers correctly', () => {
    mockExistsSync.mockImplementation((p: fs.PathLike) => {
      return String(p) === '/usr/local/bin/rust-analyzer'
    })

    const result = detectInstalledServers()
    const rust = result.find(s => s.languageId === 'rust')
    const python = result.find(s => s.languageId === 'python')

    expect(rust?.isInstalled).toBe(true)
    expect(rust?.binaryPath).toBe('/usr/local/bin/rust-analyzer')
    expect(python?.isInstalled).toBe(false)
    expect(python?.binaryPath).toBeNull()
  })
})
