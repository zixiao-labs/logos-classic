/**
 * Intelligence Store 单元测试
 * 测试 .logos 项目级智能模式设置 + 混合模式状态管理
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

// Mock IntelligenceManager 在导入 store 之前
vi.mock('@/services/lsp', () => ({
  getIntelligenceManager: vi.fn(() => ({
    setMode: vi.fn().mockResolvedValue(undefined),
    initialize: vi.fn().mockResolvedValue(undefined),
    openProject: vi.fn().mockResolvedValue(undefined),
    closeProject: vi.fn().mockResolvedValue(undefined),
    syncFile: vi.fn(),
    updateDiagnostics: vi.fn()
  }))
}))

import { useIntelligenceStore } from '@/stores/intelligence'
import type { HybridServerInfo } from '@/stores/intelligence'
import { useSettingsStore } from '@/stores/settings'

// Mock window.electronAPI
const mockElectronAPI = {
  intelligence: {
    setMode: vi.fn().mockResolvedValue(undefined),
    loadMergedSettings: vi.fn(),
    saveProjectSettings: vi.fn().mockResolvedValue(undefined)
  }
}

// @ts-ignore
global.window = {
  electronAPI: mockElectronAPI
}

describe('Intelligence Store - Project Settings', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  describe('loadFromProject', () => {
    it('应该从 .logos 加载项目设置并应用', async () => {
      const intelligenceStore = useIntelligenceStore()
      const settingsStore = useSettingsStore()
      settingsStore.setLSPMode('smart')

      const projectRoot = '/test/project'
      const mergedSettings = {
        preferredMode: 'smart' as const,
        autoSelect: false,
        smartModeThreshold: { maxFiles: 3000, maxMemoryMB: 1500 }
      }

      mockElectronAPI.intelligence.loadMergedSettings.mockResolvedValue(mergedSettings)

      await intelligenceStore.loadFromProject(projectRoot)

      expect(mockElectronAPI.intelligence.loadMergedSettings).toHaveBeenCalledWith(
        projectRoot,
        expect.objectContaining({
          preferredMode: 'smart',
          autoSelect: true,
          smartModeThreshold: expect.objectContaining({
            maxFiles: 5000,
            maxMemoryMB: 2048
          })
        })
      )
      expect(intelligenceStore.mode).toBe('smart')
      expect(intelligenceStore.autoSelect).toBe(false)
      expect(intelligenceStore.smartModeThreshold.maxFiles).toBe(3000)
    })

    it('应该处理加载失败', async () => {
      const intelligenceStore = useIntelligenceStore()
      const projectRoot = '/test/project'

      mockElectronAPI.intelligence.loadMergedSettings.mockRejectedValue(
        new Error('Failed to load')
      )

      await expect(intelligenceStore.loadFromProject(projectRoot)).resolves.not.toThrow()
    })
  })

  describe('persistToProject', () => {
    it('应该保存当前设置到 .logos', async () => {
      const intelligenceStore = useIntelligenceStore()
      intelligenceStore.mode = 'smart'
      intelligenceStore.autoSelect = true
      intelligenceStore.smartModeThreshold = { maxFiles: 5000, maxMemoryMB: 2048 }

      const projectRoot = '/test/project'

      await intelligenceStore.persistToProject(projectRoot)

      expect(mockElectronAPI.intelligence.saveProjectSettings).toHaveBeenCalledWith(
        projectRoot,
        {
          preferredMode: 'smart',
          autoSelect: true,
          smartModeThreshold: { maxFiles: 5000, maxMemoryMB: 2048 }
        }
      )
    })

    it('应该处理保存失败', async () => {
      const intelligenceStore = useIntelligenceStore()
      const projectRoot = '/test/project'

      mockElectronAPI.intelligence.saveProjectSettings.mockRejectedValue(
        new Error('Failed to save')
      )

      await expect(intelligenceStore.persistToProject(projectRoot)).resolves.not.toThrow()
    })
  })

  describe('setMode', () => {
    it('should not switch when already in the same mode', async () => {
      const intelligenceStore = useIntelligenceStore()
      expect(intelligenceStore.mode).toBe('smart')

      await intelligenceStore.setMode('smart')

      // setMode on electron API should not be called since mode is already smart
      expect(mockElectronAPI.intelligence.setMode).not.toHaveBeenCalled()
    })
  })
})

describe('Intelligence Store - Hybrid Mode', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  describe('initial state', () => {
    it('should have empty hybrid servers and detection not done', () => {
      const store = useIntelligenceStore()
      expect(store.hybridServers).toEqual([])
      expect(store.hybridDetectionDone).toBe(false)
    })

    it('should always default to smart mode', () => {
      const store = useIntelligenceStore()
      expect(store.mode).toBe('smart')
    })
  })

  describe('setHybridServers', () => {
    it('should set hybrid servers and mark detection done', () => {
      const store = useIntelligenceStore()
      const servers: HybridServerInfo[] = [
        {
          languageId: 'rust',
          serverName: 'rust-analyzer',
          status: 'running',
          capabilities: ['completions', 'diagnostics', 'hover']
        },
        {
          languageId: 'python',
          serverName: 'pyright',
          status: 'detected',
          capabilities: ['completions']
        }
      ]

      store.setHybridServers(servers)

      expect(store.hybridServers).toHaveLength(2)
      expect(store.hybridServers[0].languageId).toBe('rust')
      expect(store.hybridServers[0].status).toBe('running')
      expect(store.hybridDetectionDone).toBe(true)
    })

    it('should replace existing servers', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'running', capabilities: [] }
      ])
      expect(store.hybridServers).toHaveLength(1)

      store.setHybridServers([
        { languageId: 'python', serverName: 'pyright', status: 'running', capabilities: [] }
      ])
      expect(store.hybridServers).toHaveLength(1)
      expect(store.hybridServers[0].languageId).toBe('python')
    })
  })

  describe('updateHybridServerStatus', () => {
    it('should update status of existing server', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'starting', capabilities: [] }
      ])

      store.updateHybridServerStatus('rust', 'running')
      expect(store.hybridServers[0].status).toBe('running')
    })

    it('should update error message when provided', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'go', serverName: 'gopls', status: 'starting', capabilities: [] }
      ])

      store.updateHybridServerStatus('go', 'error', 'Failed to connect')
      expect(store.hybridServers[0].status).toBe('error')
      expect(store.hybridServers[0].errorMessage).toBe('Failed to connect')
    })

    it('should do nothing if server not found', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'running', capabilities: [] }
      ])

      store.updateHybridServerStatus('python', 'running')
      expect(store.hybridServers).toHaveLength(1)
      expect(store.hybridServers[0].languageId).toBe('rust')
    })
  })

  describe('activeHybridServers getter', () => {
    it('should return only running or starting servers', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'running', capabilities: [] },
        { languageId: 'python', serverName: 'pyright', status: 'stopped', capabilities: [] },
        { languageId: 'go', serverName: 'gopls', status: 'starting', capabilities: [] },
        { languageId: 'java', serverName: 'jdtls', status: 'error', capabilities: [] },
      ])

      const active = store.activeHybridServers
      expect(active).toHaveLength(2)
      expect(active.map(s => s.languageId)).toEqual(['rust', 'go'])
    })

    it('should return empty when no servers are active', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'stopped', capabilities: [] },
      ])
      expect(store.activeHybridServers).toHaveLength(0)
    })
  })

  describe('hasHybridLSP getter', () => {
    it('should return true for languages with running LSP', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'running', capabilities: [] },
        { languageId: 'python', serverName: 'pyright', status: 'stopped', capabilities: [] },
      ])

      expect(store.hasHybridLSP('rust')).toBe(true)
      expect(store.hasHybridLSP('python')).toBe(false)
      expect(store.hasHybridLSP('go')).toBe(false)
    })
  })

  describe('reset', () => {
    it('should clear hybrid state', () => {
      const store = useIntelligenceStore()
      store.setHybridServers([
        { languageId: 'rust', serverName: 'rust-analyzer', status: 'running', capabilities: [] },
      ])
      expect(store.hybridServers).toHaveLength(1)
      expect(store.hybridDetectionDone).toBe(true)

      store.reset()
      expect(store.hybridServers).toEqual([])
      expect(store.hybridDetectionDone).toBe(false)
      expect(store.mode).toBe('smart')
    })
  })
})
