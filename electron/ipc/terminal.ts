import { ipcRenderer } from 'electron'
import type { TerminalCreateOptions, TerminalDataEvent, TerminalExitEvent } from '../types/core'

export const terminalApi = {
  // 创建终端
  create: (id: string, options?: TerminalCreateOptions): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('terminal:create', id, options),

  // 写入数据
  write: (id: string, data: string): void =>
    ipcRenderer.send('terminal:write', id, data),

  // 调整大小
  resize: (id: string, cols: number, rows: number): void =>
    ipcRenderer.send('terminal:resize', id, cols, rows),

  // 销毁终端
  destroy: (id: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('terminal:destroy', id),

  // 获取终端信息
  info: (id: string): Promise<{ cols: number; rows: number } | null> =>
    ipcRenderer.invoke('terminal:info', id),

  // 获取所有终端 ID
  list: (): Promise<string[]> =>
    ipcRenderer.invoke('terminal:list'),

  // 监听终端数据
  onData: (callback: (event: TerminalDataEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: TerminalDataEvent) => callback(event)
    ipcRenderer.on('terminal:data', handler)
    return () => ipcRenderer.removeListener('terminal:data', handler)
  },

  // 监听终端退出
  onExit: (callback: (event: TerminalExitEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: TerminalExitEvent) => callback(event)
    ipcRenderer.on('terminal:exit', handler)
    return () => ipcRenderer.removeListener('terminal:exit', handler)
  }
}
