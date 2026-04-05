import { ipcRenderer } from 'electron'
import type {
  SSHConnectionConfig,
  RemoteConnection,
  RemoteOperationResult,
  RemoteFileNode,
  RemoteFileStat,
  RemoteTerminalOptions,
  ConnectionState
} from '../types/remote'
import type { UpdateState } from '../types/debug'

export const remoteApi = {
  // 连接管理
  connect: (config: SSHConnectionConfig): Promise<RemoteOperationResult<RemoteConnection>> =>
    ipcRenderer.invoke('remote:connect', config),

  disconnect: (connectionId: string): Promise<RemoteOperationResult> =>
    ipcRenderer.invoke('remote:disconnect', connectionId),

  getConnection: (connectionId: string): Promise<RemoteConnection | undefined> =>
    ipcRenderer.invoke('remote:getConnection', connectionId),

  listConnections: (): Promise<RemoteConnection[]> =>
    ipcRenderer.invoke('remote:listConnections'),

  testConnection: (config: SSHConnectionConfig): Promise<RemoteOperationResult> =>
    ipcRenderer.invoke('remote:testConnection', config),

  // 保存的连接
  saveConnection: (config: SSHConnectionConfig): Promise<RemoteOperationResult<SSHConnectionConfig>> =>
    ipcRenderer.invoke('remote:saveConnection', config),

  deleteSavedConnection: (connectionId: string): Promise<RemoteOperationResult> =>
    ipcRenderer.invoke('remote:deleteSavedConnection', connectionId),

  getSavedConnections: (): Promise<SSHConnectionConfig[]> =>
    ipcRenderer.invoke('remote:getSavedConnections'),

  // 文件系统操作
  fs: {
    readDirectory: (connectionId: string, dirPath: string, recursive?: boolean): Promise<RemoteOperationResult<RemoteFileNode[]>> =>
      ipcRenderer.invoke('remote:fs:readDirectory', connectionId, dirPath, recursive),

    readFile: (connectionId: string, filePath: string): Promise<RemoteOperationResult<string>> =>
      ipcRenderer.invoke('remote:fs:readFile', connectionId, filePath),

    writeFile: (connectionId: string, filePath: string, content: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:fs:writeFile', connectionId, filePath, content),

    createFile: (connectionId: string, filePath: string, content?: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:fs:createFile', connectionId, filePath, content),

    createDirectory: (connectionId: string, dirPath: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:fs:createDirectory', connectionId, dirPath),

    deleteItem: (connectionId: string, itemPath: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:fs:deleteItem', connectionId, itemPath),

    renameItem: (connectionId: string, oldPath: string, newPath: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:fs:renameItem', connectionId, oldPath, newPath),

    exists: (connectionId: string, itemPath: string): Promise<boolean> =>
      ipcRenderer.invoke('remote:fs:exists', connectionId, itemPath),

    stat: (connectionId: string, itemPath: string): Promise<RemoteOperationResult<RemoteFileStat>> =>
      ipcRenderer.invoke('remote:fs:stat', connectionId, itemPath)
  },

  // 终端操作
  terminal: {
    create: (connectionId: string, terminalId: string, options?: RemoteTerminalOptions): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:terminal:create', connectionId, terminalId, options),

    write: (connectionId: string, terminalId: string, data: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:terminal:write', connectionId, terminalId, data),

    resize: (connectionId: string, terminalId: string, cols: number, rows: number): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:terminal:resize', connectionId, terminalId, cols, rows),

    destroy: (connectionId: string, terminalId: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:terminal:destroy', connectionId, terminalId)
  },

  // 端口转发
  port: {
    forward: (connectionId: string, config: { localPort: number; remoteHost: string; remotePort: number }): Promise<RemoteOperationResult<{ id: string; connectionId: string; config: { localPort: number; remoteHost: string; remotePort: number }; state: string; error?: string }>> =>
      ipcRenderer.invoke('remote:port:forward', connectionId, config),

    unforward: (forwardId: string): Promise<RemoteOperationResult> =>
      ipcRenderer.invoke('remote:port:unforward', forwardId),

    list: (connectionId: string): Promise<Array<{ id: string; connectionId: string; config: { localPort: number; remoteHost: string; remotePort: number }; state: string; error?: string }>> =>
      ipcRenderer.invoke('remote:port:list', connectionId)
  },

  // 文件监视
  watch: (connectionId: string, remotePath: string): Promise<RemoteOperationResult<string>> =>
    ipcRenderer.invoke('remote:watch', connectionId, remotePath),

  unwatch: (watchId: string): Promise<RemoteOperationResult> =>
    ipcRenderer.invoke('remote:unwatch', watchId),

  // 事件监听
  onConnectionStateChanged: (callback: (data: { connectionId: string; state: ConnectionState; error?: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { connectionId: string; state: ConnectionState; error?: string }) => callback(data)
    ipcRenderer.on('remote:connectionStateChanged', handler)
    return () => ipcRenderer.removeListener('remote:connectionStateChanged', handler)
  },

  onTerminalData: (callback: (data: { connectionId: string; terminalId: string; data: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { connectionId: string; terminalId: string; data: string }) => callback(data)
    ipcRenderer.on('remote:terminal:data', handler)
    return () => ipcRenderer.removeListener('remote:terminal:data', handler)
  },

  onTerminalExit: (callback: (data: { connectionId: string; terminalId: string; exitCode?: number }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { connectionId: string; terminalId: string; exitCode?: number }) => callback(data)
    ipcRenderer.on('remote:terminal:exit', handler)
    return () => ipcRenderer.removeListener('remote:terminal:exit', handler)
  },

  onPortForwardChanged: (callback: (data: { forwardId: string; state: string; error?: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { forwardId: string; state: string; error?: string }) => callback(data)
    ipcRenderer.on('remote:port:changed', handler)
    return () => ipcRenderer.removeListener('remote:port:changed', handler)
  },

  onFileChanged: (callback: (data: { connectionId: string; type: 'created' | 'changed' | 'deleted'; path: string; isDirectory: boolean }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { connectionId: string; type: 'created' | 'changed' | 'deleted'; path: string; isDirectory: boolean }) => callback(data)
    ipcRenderer.on('remote:fileChanged', handler)
    return () => ipcRenderer.removeListener('remote:fileChanged', handler)
  }
}

export const updaterApi = {
  // 检查更新
  check: (): Promise<{ success: boolean; result?: unknown; error?: string }> =>
    ipcRenderer.invoke('updater:check'),

  // 下载更新
  download: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('updater:download'),

  // 安装更新（退出并安装）
  install: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('updater:install'),

  // 获取当前状态
  getStatus: (): Promise<UpdateState> =>
    ipcRenderer.invoke('updater:getStatus'),

  // 设置自动下载
  setAutoDownload: (enabled: boolean): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('updater:setAutoDownload', enabled),

  // 监听更新状态
  onStatus: (callback: (state: UpdateState) => void) => {
    const handler = (_: Electron.IpcRendererEvent, state: UpdateState) => callback(state)
    ipcRenderer.on('updater:status', handler)
    return () => ipcRenderer.removeListener('updater:status', handler)
  }
}
