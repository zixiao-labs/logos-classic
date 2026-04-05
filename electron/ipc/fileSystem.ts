import { ipcRenderer } from 'electron'
import type { FileNode, FileStat, FileChangeEvent } from '../types/core'

export const fileSystemApi = {
  // 对话框
  openFolderDialog: (): Promise<string | null> =>
    ipcRenderer.invoke('fs:openFolderDialog'),

  openFileDialog: (options?: {
    filters?: { name: string; extensions: string[] }[]
    multiple?: boolean
  }): Promise<string | string[] | null> =>
    ipcRenderer.invoke('fs:openFileDialog', options),

  saveFileDialog: (options?: {
    defaultPath?: string
    filters?: { name: string; extensions: string[] }[]
  }): Promise<string | null> =>
    ipcRenderer.invoke('fs:saveFileDialog', options),

  // 读取操作
  readDirectory: (dirPath: string, recursive?: boolean): Promise<FileNode[]> =>
    ipcRenderer.invoke('fs:readDirectory', dirPath, recursive),

  readFile: (filePath: string): Promise<string> =>
    ipcRenderer.invoke('fs:readFile', filePath),

  readFileBuffer: (filePath: string): Promise<Buffer> =>
    ipcRenderer.invoke('fs:readFileBuffer', filePath),

  // 写入操作
  writeFile: (filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke('fs:writeFile', filePath, content),

  createFile: (filePath: string, content?: string): Promise<void> =>
    ipcRenderer.invoke('fs:createFile', filePath, content),

  createDirectory: (dirPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:createDirectory', dirPath),

  // 文件操作
  deleteItem: (itemPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:deleteItem', itemPath),

  renameItem: (oldPath: string, newPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:renameItem', oldPath, newPath),

  moveItem: (sourcePath: string, targetPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:moveItem', sourcePath, targetPath),

  copyItem: (sourcePath: string, targetPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:copyItem', sourcePath, targetPath),

  // 信息查询
  exists: (itemPath: string): Promise<boolean> =>
    ipcRenderer.invoke('fs:exists', itemPath),

  stat: (itemPath: string): Promise<FileStat> =>
    ipcRenderer.invoke('fs:stat', itemPath),

  // 路径操作
  getHomeDir: (): Promise<string> =>
    ipcRenderer.invoke('fs:getHomeDir'),

  getPathSeparator: (): Promise<string> =>
    ipcRenderer.invoke('fs:getPathSeparator'),

  joinPath: (...parts: string[]): Promise<string> =>
    ipcRenderer.invoke('fs:joinPath', ...parts),

  dirname: (filePath: string): Promise<string> =>
    ipcRenderer.invoke('fs:dirname', filePath),

  basename: (filePath: string): Promise<string> =>
    ipcRenderer.invoke('fs:basename', filePath),

  extname: (filePath: string): Promise<string> =>
    ipcRenderer.invoke('fs:extname', filePath),

  // 文件监听
  watchDirectory: (dirPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:watchDirectory', dirPath),

  unwatchDirectory: (dirPath: string): Promise<void> =>
    ipcRenderer.invoke('fs:unwatchDirectory', dirPath),

  unwatchAll: (): Promise<void> =>
    ipcRenderer.invoke('fs:unwatchAll'),

  onFileChange: (callback: (event: FileChangeEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: FileChangeEvent) => callback(event)
    ipcRenderer.on('fs:change', handler)
    return () => ipcRenderer.removeListener('fs:change', handler)
  }
}
