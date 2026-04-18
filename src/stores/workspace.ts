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
        // Use platform separator for boundary-aware matching
        const sep = filePath.includes('\\') ? '\\' : '/'
        // Filter folders where filePath is exactly the folder path or starts with folder path + separator
        const matches = state.folders.filter(f =>
          filePath === f.path || filePath.startsWith(f.path + sep)
        )
        // Return the folder with the longest path (most specific match)
        if (matches.length === 0) return null
        return matches.reduce((longest, current) =>
          current.path.length > longest.path.length ? current : longest
        )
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

        // 解析相对路径（支持 Windows 反斜杠和盘符路径）
        const sep = filePath.includes('\\') ? '\\' : '/'
        const workspaceDir = filePath.substring(0, Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')))
        const isAbsolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)
        const resolvedFolders = workspace.folders.map(f => ({
          ...f,
          path: isAbsolute(f.path) ? f.path : `${workspaceDir}${sep}${f.path}`
        }))

        // Teardown previous workspace before opening new one
        const fileExplorerStore = useFileExplorerStore()
        const intelligenceStore = useIntelligenceStore()

        // Close all intelligence projects for previous folders
        for (const folder of this.folders) {
          try {
            await window.electronAPI.intelligence.closeProject(folder.path)
          } catch (error) {
            console.error(`[Workspace] Failed to close project for ${folder.path}:`, error)
          }
        }

        // Close and unwatch previous file explorer roots
        if (this.folders.length > 0) {
          for (const folder of this.folders) {
            try {
              await fileExplorerStore.removeFolder(folder.path)
            } catch (error) {
              console.error(`[Workspace] Failed to remove folder ${folder.path}:`, error)
            }
          }
        }

        // 打开第一个文件夹作为主根，然后添加其余文件夹
        if (resolvedFolders.length > 0) {
          const attached: WorkspaceFolder[] = []

          const firstOk = await fileExplorerStore.openFolder(resolvedFolders[0].path)
          if (!firstOk) {
            const msg = `Failed to attach workspace root: ${resolvedFolders[0].path}`
            console.error(`[Workspace] ${msg}`)
            throw new Error(msg)
          }
          attached.push(resolvedFolders[0])

          for (let i = 1; i < resolvedFolders.length; i++) {
            const ok = await fileExplorerStore.addFolder(resolvedFolders[i].path)
            if (!ok) {
              // Roll back previously attached roots so saved workspace doesn't diverge from explorer
              for (const folder of attached) {
                try {
                  await fileExplorerStore.removeFolder(folder.path)
                } catch (error) {
                  console.error(`[Workspace] Rollback failed for ${folder.path}:`, error)
                }
              }
              const msg = `Failed to attach workspace root: ${resolvedFolders[i].path}`
              console.error(`[Workspace] ${msg}`)
              throw new Error(msg)
            }
            attached.push(resolvedFolders[i])
          }

          // All roots attached — now commit workspace state
          this.workspaceFilePath = filePath
          this.folders = resolvedFolders
          this.settings = workspace.settings || {}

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
        } else {
          // 无文件夹的工作区仍然提交元数据
          this.workspaceFilePath = filePath
          this.folders = resolvedFolders
          this.settings = workspace.settings || {}
        }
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
     * 保存工作区为新文件（弹出保存对话框）
     * @returns true if saved successfully, false if cancelled
     */
    async saveWorkspaceAs(): Promise<boolean> {
      const fileExplorerStore = useFileExplorerStore()
      const defaultName = fileExplorerStore.rootFolderName || 'workspace'

      // 使用文件保存对话框让用户选择路径
      const savePath = await window.electronAPI.fileSystem.saveFileDialog({
        defaultPath: `${defaultName}.logos-workspace.json`,
        filters: [{ name: 'Logos Workspace', extensions: ['logos-workspace.json'] }]
      })

      if (!savePath) return false // 用户取消

      await this.saveWorkspace(savePath)
      return true
    },

    /**
     * 添加文件夹到工作区
     * 同时更新 workspace 和 fileExplorer 两个 store 的状态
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

      // 委托给 fileExplorerStore 来添加文件夹（处理文件树读取、监听等）
      const added = await fileExplorerStore.addFolder(folderPath)
      if (!added) return

      // 如果当前是单文件夹模式且没有工作区文件，从当前根创建工作区
      if (!this.workspaceFilePath && this.folders.length === 0 && fileExplorerStore.rootPath) {
        // Guard: only seed if not already the same path as we're adding
        if (fileExplorerStore.rootPath !== folderPath) {
          this.folders.push({ path: fileExplorerStore.rootPath })
        }
      }

      this.folders.push({ path: folderPath })

      // 打开智能系统
      try {
        await window.electronAPI.intelligence.openProject(folderPath)
      } catch (error) {
        console.error(`[Workspace] Failed to open project for ${folderPath}:`, error)
      }
    },

    /**
     * 从工作区移除文件夹
     */
    async removeFolder(path: string) {
      const index = this.folders.findIndex(f => f.path === path)
      if (index === -1) return

      this.folders.splice(index, 1)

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

      // 委托给 fileExplorerStore 来移除文件夹（处理 rootPaths, trees, 监听等）
      const fileExplorerStore = useFileExplorerStore()
      await fileExplorerStore.removeFolder(path)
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