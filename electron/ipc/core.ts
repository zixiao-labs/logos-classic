import { ipcRenderer } from 'electron'

export const coreApi = {
  // ============ 应用信息 ============
  getVersion: () => ipcRenderer.invoke('app:version'),
  getPlatform: () => ipcRenderer.invoke('app:platform'),
  platform: process.platform,

  // ============ Shell 操作 ============
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),

  // ============ 窗口控制 ============
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),

  // ============ 遥测控制 ============
  telemetry: {
    enable: (): Promise<boolean> => ipcRenderer.invoke('telemetry:enable'),
    disable: (): Promise<boolean> => ipcRenderer.invoke('telemetry:disable'),
    isEnabled: (): Promise<boolean> => ipcRenderer.invoke('telemetry:isEnabled')
  }
}
