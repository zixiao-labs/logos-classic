/**
 * 文件资源管理器状态管理
 * 支持单文件夹和多工作区（多根目录）模式
 */

import { defineStore } from 'pinia'
import type { FileNode, FileExplorerState } from '@/types'

export const useFileExplorerStore = defineStore('fileExplorer', {
  state: (): FileExplorerState => ({
    rootPath: null,
    rootPaths: [],
    tree: [],
    trees: {},
    selectedPath: null,
    loading: false,
    error: null
  }),

  getters: {
    /** 是否已打开文件夹 */
    hasOpenFolder: (state) => state.rootPath !== null || state.rootPaths.length > 0,

    /** 是否为多根模式 */
    isMultiRoot: (state) => state.rootPaths.length > 1,

    /** 根文件夹名称（兼容：第一个根的名称） */
    rootFolderName: (state) => {
      const path = state.rootPath || state.rootPaths[0]
      if (!path) return ''
      return path.split(/[\\/]/).pop() || path
    },

    /** 获取所有根的文件树（多根模式时合并，单根模式时返回 tree） */
    allTrees: (state): { rootPath: string; rootName: string; nodes: FileNode[] }[] => {
      if (state.rootPaths.length > 1) {
        return state.rootPaths.map(p => ({
          rootPath: p,
          rootName: p.split(/[\\/]/).pop() || p,
          nodes: state.trees[p] || []
        }))
      }
      // 单根模式
      if (state.rootPath) {
        return [{
          rootPath: state.rootPath,
          rootName: state.rootPath.split(/[\\/]/).pop() || state.rootPath,
          nodes: state.tree
        }]
      }
      return []
    },

    /** 获取选中节点 */
    selectedNode: (state) => {
      if (!state.selectedPath) return null
      // 先从单根树搜索
      const fromTree = findNodeByPath(state.tree, state.selectedPath)
      if (fromTree) return fromTree
      // 再从多根树搜索
      for (const nodes of Object.values(state.trees)) {
        const found = findNodeByPath(nodes, state.selectedPath)
        if (found) return found
      }
      return null
    }
  },

  actions: {
    /**
     * 打开文件夹
     */
    async openFolder(path?: string) {
      this.loading = true
      this.error = null

      try {
        // 如果没有提供路径，则打开对话框选择
        let folderPath: string | null | undefined = path
        if (!folderPath) {
          folderPath = await window.electronAPI.fileSystem.openFolderDialog()
          if (!folderPath) {
            this.loading = false
            return false
          }
        }

        // 读取目录结构
        const tree = await window.electronAPI.fileSystem.readDirectory(folderPath, false)

        this.rootPath = folderPath
        this.rootPaths = [folderPath]
        this.tree = tree
        this.trees = { [folderPath]: tree }
        this.selectedPath = null

        if (window.electronAPI?.extensions?.setWorkspaceRoot) {
          await window.electronAPI.extensions.setWorkspaceRoot(folderPath)
        }

        // 开始监听文件变化
        await window.electronAPI.fileSystem.watchDirectory(folderPath)

        return true
      } catch (error) {
        this.error = (error as Error).message
        return false
      } finally {
        this.loading = false
      }
    },

    /**
     * 添加文件夹到工作区（多根模式）
     */
    async addFolder(path?: string) {
      let folderPath: string | null | undefined = path
      if (!folderPath) {
        folderPath = await window.electronAPI.fileSystem.openFolderDialog()
        if (!folderPath) return false
      }

      // 空窗口时第一个文件夹走 openFolder，确保单根渲染路径有可见根
      if (!this.rootPath && this.rootPaths.length === 0) {
        return this.openFolder(folderPath)
      }

      // 检查是否已存在
      if (this.rootPaths.includes(folderPath)) return false

      this.loading = true
      try {
        const tree = await window.electronAPI.fileSystem.readDirectory(folderPath, false)

        this.rootPaths.push(folderPath)
        this.trees[folderPath] = tree

        // 如果之前是单根模式，确保当前树也在 trees 中
        if (this.rootPath && !this.trees[this.rootPath]) {
          this.trees[this.rootPath] = this.tree
        }

        // 监听文件变化
        await window.electronAPI.fileSystem.watchDirectory(folderPath)

        return true
      } catch (error) {
        this.error = (error as Error).message
        return false
      } finally {
        this.loading = false
      }
    },

    /**
     * 从工作区移除文件夹
     */
    async removeFolder(path: string) {
      const index = this.rootPaths.indexOf(path)
      if (index === -1) return

      this.rootPaths.splice(index, 1)
      delete this.trees[path]

      // 停止监听
      await window.electronAPI.fileSystem.unwatchDirectory(path)

      // 如果移除后只剩一个根，切回单根模式
      if (this.rootPaths.length === 1) {
        this.rootPath = this.rootPaths[0]
        this.tree = this.trees[this.rootPath] || []
      } else if (this.rootPaths.length === 0) {
        this.rootPath = null
        this.tree = []
      }

      // 清除选中状态（如果在被移除的文件夹中）
      if (this.selectedPath?.startsWith(path)) {
        this.selectedPath = null
      }
    },

    /**
     * 关闭文件夹
     */
    async closeFolder() {
      // 取消所有文件监听
      for (const rootPath of this.rootPaths) {
        await window.electronAPI.fileSystem.unwatchDirectory(rootPath)
      }
      if (this.rootPath && !this.rootPaths.includes(this.rootPath)) {
        await window.electronAPI.fileSystem.unwatchDirectory(this.rootPath)
      }

      this.rootPath = null
      this.rootPaths = []
      this.tree = []
      this.trees = {}
      this.selectedPath = null
      this.error = null

      if (window.electronAPI?.extensions?.setWorkspaceRoot) {
        await window.electronAPI.extensions.setWorkspaceRoot(null)
      }
    },

    /**
     * 刷新文件树
     */
    async refreshTree() {
      this.loading = true
      this.error = null

      try {
        if (this.rootPaths.length > 1) {
          // 多根模式：刷新所有根
          for (const rootPath of this.rootPaths) {
            const tree = await window.electronAPI.fileSystem.readDirectory(rootPath, false)
            this.trees[rootPath] = tree
          }
        } else if (this.rootPath) {
          // 单根模式
          const tree = await window.electronAPI.fileSystem.readDirectory(this.rootPath, false)
          this.tree = tree
          if (this.rootPaths.length === 1) {
            this.trees[this.rootPath] = tree
          }
        }
      } catch (error) {
        this.error = (error as Error).message
      } finally {
        this.loading = false
      }
    },

    /**
     * 展开节点
     */
    async expandNode(path: string) {
      const node = this._findNode(path)
      if (!node || node.type !== 'directory') return

      try {
        const children = await window.electronAPI.fileSystem.readDirectory(path, false)
        node.children = children
        node.expanded = true
      } catch (error) {
        console.error('展开节点失败:', error)
      }
    },

    /**
     * 折叠节点
     */
    collapseNode(path: string) {
      const node = this._findNode(path)
      if (!node || node.type !== 'directory') return
      node.expanded = false
    },

    /**
     * 切换节点展开/折叠状态
     */
    async toggleNode(path: string) {
      const node = this._findNode(path)
      if (!node || node.type !== 'directory') return

      if (node.expanded) {
        this.collapseNode(path)
      } else {
        await this.expandNode(path)
      }
    },

    /**
     * 选中节点
     */
    selectNode(path: string | null) {
      this.selectedPath = path
    },

    /**
     * 创建文件
     */
    async createFile(parentPath: string, fileName: string) {
      if (!this.rootPath && this.rootPaths.length === 0) return false

      try {
        const filePath = `${parentPath}/${fileName}`
        await window.electronAPI.fileSystem.createFile(filePath)
        await this.refreshNode(parentPath)
        this.selectedPath = filePath
        return true
      } catch (error) {
        this.error = (error as Error).message
        return false
      }
    },

    /**
     * 创建文件夹
     */
    async createDirectory(parentPath: string, dirName: string) {
      if (!this.rootPath && this.rootPaths.length === 0) return false

      try {
        const dirPath = `${parentPath}/${dirName}`
        await window.electronAPI.fileSystem.createDirectory(dirPath)
        await this.refreshNode(parentPath)
        return true
      } catch (error) {
        this.error = (error as Error).message
        return false
      }
    },

    /**
     * 删除文件或文件夹
     */
    async deleteItem(path: string) {
      if (!this.rootPath && this.rootPaths.length === 0) return false

      try {
        await window.electronAPI.fileSystem.deleteItem(path)
        const parentPath = await window.electronAPI.fileSystem.dirname(path)
        await this.refreshNode(parentPath)

        if (this.selectedPath === path) {
          this.selectedPath = null
        }
        return true
      } catch (error) {
        this.error = (error as Error).message
        return false
      }
    },

    /**
     * 重命名文件或文件夹
     */
    async renameItem(oldPath: string, newName: string) {
      if (!this.rootPath && this.rootPaths.length === 0) return { success: false, newPath: oldPath }

      try {
        const parentPath = await window.electronAPI.fileSystem.dirname(oldPath)
        const newPath = `${parentPath}/${newName}`
        await window.electronAPI.fileSystem.renameItem(oldPath, newPath)
        await this.refreshNode(parentPath)

        if (this.selectedPath === oldPath) {
          this.selectedPath = newPath
        }
        return { success: true, newPath }
      } catch (error) {
        this.error = (error as Error).message
        return { success: false, newPath: oldPath }
      }
    },

    /**
     * 刷新指定节点
     */
    async refreshNode(path: string) {
      // 检查是否是某个根目录
      if (this.rootPaths.includes(path)) {
        const tree = await window.electronAPI.fileSystem.readDirectory(path, false)
        this.trees[path] = tree
        if (path === this.rootPath) {
          this.tree = tree
        }
        return
      }

      if (path === this.rootPath) {
        await this.refreshTree()
        return
      }

      const node = this._findNode(path)
      if (node && node.type === 'directory') {
        try {
          const children = await window.electronAPI.fileSystem.readDirectory(path, false)
          node.children = children
        } catch (error) {
          console.error('刷新节点失败:', error)
        }
      }
    },

    /**
     * 处理文件变化事件
     */
    handleFileChange(_event: { type: string; path: string }) {
      this.refreshTree()
    },

    /**
     * 折叠所有节点
     */
    collapseAll() {
      const collapseRecursive = (nodes: FileNode[]) => {
        for (const node of nodes) {
          if (node.type === 'directory') {
            node.expanded = false
            if (node.children) {
              collapseRecursive(node.children)
            }
          }
        }
      }
      // 折叠所有树
      collapseRecursive(this.tree)
      for (const nodes of Object.values(this.trees)) {
        collapseRecursive(nodes)
      }
    },

    /**
     * 内部方法：在所有树中查找节点
     */
    _findNode(path: string): FileNode | null {
      // 先从单根树搜索
      const fromTree = findNodeByPath(this.tree, path)
      if (fromTree) return fromTree
      // 再从多根树搜索
      for (const nodes of Object.values(this.trees)) {
        const found = findNodeByPath(nodes, path)
        if (found) return found
      }
      return null
    }
  }
})

/**
 * 根据路径查找节点
 */
function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node
    }
    if (node.type === 'directory' && node.children) {
      const found = findNodeByPath(node.children, targetPath)
      if (found) return found
    }
  }
  return null
}
