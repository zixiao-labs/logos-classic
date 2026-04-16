/**
 * 多工作区状态管理
 * 管理工作区文件夹列表、工作区文件读写、设置级联
 */

import { defineStore } from 'pinia'
import { useFileExplorerStore } from './fileExplorer'
import { useIntelligenceStore } from './intelligence'
import type { WorkspaceState, WorkspaceFolder, WorkspaceFile } from '@/types/workspace'

export const useWorkspaceStore = defineStore('workspace', {
  state: (): WorkspaceState => ({
    workspaceFilePath: null,
    folders: [],
    settings: {}
  }),

  getters: {
    /** 是否为多根目录工作区 */
    isMultiRoot: (state): boolean => state.folders.length > 1,

    /** 所有根路径 */
    rootPaths: (state): string[] => state.folders.map(f => f.path),

    /** 工作区名称 */
    workspaceName: (state): string | null => {
      if (!state.workspaceFilePath) return null
      const name = state.workspaceFilePath.split(/[\\/]/).pop() || ''
      return name.replace('.logos-workspace.json', '')
    },

    /** 获取指定文件路径所属的工作区文件夹 */
    folderForPath: (state) => {
      return (filePath: string): WorkspaceFolder | null => {
        return state.folders.find(f => filePath.startsWith(f.path)) ?? null
      }
    },

    /** 获取文件夹的显示名称 */
    folderDisplayName: () => {
      return (folder: WorkspaceFolder): string => {
        if (folder.name) return folder.name
        return folder.path.split(/[\\/]/).pop() || folder.path
      }
    }
  },

  actions: {
    /**
     * 打开工作区文件
     */
    async openWorkspace(filePath: string) {
      try {
        const content = await window.electronAPI.fileSystem.readFile(filePath)
        const workspace: WorkspaceFile = JSON.parse(content)

        // 解析相对路径
        const workspaceDir = filePath.substring(0, filePath.lastIndexOf('/'))
        const resolvedFolders = workspace.folders.map(f => ({
          ...f,
          path: f.path.startsWith('/') ? f.path : `${workspaceDir}/${f.path}`
        }))

        this.workspaceFilePath = filePath
        this.folders = resolvedFolders
        this.settings = workspace.settings || {}

        // 为每个文件夹初始化文件浏览器和智能系统
        const fileExplorerStore = useFileExplorerStore()
        const intelligenceStore = useIntelligenceStore()

        // 打开第一个文件夹作为主根
        if (resolvedFolders.length > 0) {
          await fileExplorerStore.openFolder(resolvedFolders[0].path)
        }

        // 为每个文件夹打开智能系统
        for (const folder of resolvedFolders) {
          try {
            await window.electronAPI.intelligence.openProject(folder.path)
          } catch (error) {
            console.error(`[Workspace] Failed to open project for ${folder.path}:`, error)
          }
        }

        // 触发重载索引
        await intelligenceStore.reloadIndex()
      } catch (error) {
        console.error('[Workspace] Failed to open workspace:', error)
        throw error
      }
    },

    /**
     * 保存工作区文件
     */
    async saveWorkspace(filePath?: string) {
      const savePath = filePath || this.workspaceFilePath
      if (!savePath) return

      const workspace: WorkspaceFile = {
        folders: this.folders.map(f => ({ path: f.path, name: f.name })),
        settings: this.settings
      }

      await window.electronAPI.fileSystem.writeFile(savePath, JSON.stringify(workspace, null, 2))
      this.workspaceFilePath = savePath
    },

    /**
     * 保存工作区为新文件
     */
    async saveWorkspaceAs() {
      // 使用现有的文件保存对话框（如果有），否则使用默认名
      const fileExplorerStore = useFileExplorerStore()
      const defaultName = fileExplorerStore.rootFolderName || 'workspace'
      const defaultPath = fileExplorerStore.rootPath
        ? `${fileExplorerStore.rootPath}/${defaultName}.logos-workspace.json`
        : `${defaultName}.logos-workspace.json`

      // 简单实现：直接保存到默认路径
      await this.saveWorkspace(defaultPath)
    },

    /**
     * 添加文件夹到工作区
     */
    async addFolder(path?: string) {
      let folderPath: string | null | undefined = path
      if (!folderPath) {
        folderPath = await window.electronAPI.fileSystem.openFolderDialog()
        if (!folderPath) return
      }

      // 检查是否已存在
      if (this.folders.some(f => f.path === folderPath)) return

      const fileExplorerStore = useFileExplorerStore()

      // 如果当前是单文件夹模式且没有工作区文件，从当前根创建工作区
      if (!this.workspaceFilePath && this.folders.length === 0 && fileExplorerStore.rootPath) {
        this.folders.push({ path: fileExplorerStore.rootPath })
      }

      this.folders.push({ path: folderPath })

      // 监听新文件夹
      await window.electronAPI.fileSystem.watchDirectory(folderPath)

      // 打开智能系统
      try {
        await window.electronAPI.intelligence.openProject(folderPath)
      } catch (error) {
        console.error(`[Workspace] Failed to open project for ${folderPath}:`, error)
      }

      // 刷新文件浏览器
      await fileExplorerStore.refreshTree()
    },

    /**
     * 从工作区移除文件夹
     */
    async removeFolder(path: string) {
      const index = this.folders.findIndex(f => f.path === path)
      if (index === -1) return

      this.folders.splice(index, 1)

      // 停止文件监听
      await window.electronAPI.fileSystem.unwatchDirectory(path)

      // 关闭智能系统项目
      try {
        await window.electronAPI.intelligence.closeProject(path)
      } catch (error) {
        console.error(`[Workspace] Failed to close project for ${path}:`, error)
      }

      // 如果移除后只剩一个文件夹，退出工作区模式
      if (this.folders.length <= 1) {
        this.workspaceFilePath = null
      }

      // 刷新文件浏览器
      const fileExplorerStore = useFileExplorerStore()
      await fileExplorerStore.refreshTree()
    },

    /**
     * 从当前单文件夹初始化（兼容旧行为）
     */
    initFromSingleFolder(rootPath: string) {
      if (this.folders.length === 0) {
        this.folders = [{ path: rootPath }]
      }
    },

    /**
     * 重置工作区
     */
    reset() {
      this.workspaceFilePath = null
      this.folders = []
      this.settings = {}
    }
  }
})
