import { ipcRenderer } from 'electron'

export const memoryApi = {
  // 启动监控
  start: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('memory:start'),

  // 停止监控
  stop: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('memory:stop'),

  // 获取当前内存使用
  getUsage: (): Promise<{
    heapUsed: number
    heapTotal: number
    external: number
    rss: number
    heapUsedMB: number
    heapTotalMB: number
    rssMB: number
    usagePercent: number
  }> =>
    ipcRenderer.invoke('memory:getUsage'),

  // 更新配置
  updateConfig: (config: {
    interval?: number
    moderateThreshold?: number
    highThreshold?: number
    criticalThreshold?: number
    autoGC?: boolean
    autoSuggestDowngrade?: boolean
  }): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('memory:updateConfig', config),

  // 获取配置
  getConfig: (): Promise<{
    interval: number
    moderateThreshold: number
    highThreshold: number
    criticalThreshold: number
    autoGC: boolean
    autoSuggestDowngrade: boolean
  }> =>
    ipcRenderer.invoke('memory:getConfig'),

  // 手动检查
  check: (): Promise<{
    heapUsed: number
    heapTotal: number
    external: number
    rss: number
    heapUsedMB: number
    heapTotalMB: number
    rssMB: number
    usagePercent: number
  }> =>
    ipcRenderer.invoke('memory:check'),

  // 监听内存压力事件
  onPressure: (callback: (event: {
    pressure: 'low' | 'moderate' | 'high' | 'critical'
    usage: {
      heapUsed: number
      heapTotal: number
      external: number
      rss: number
      heapUsedMB: number
      heapTotalMB: number
      rssMB: number
      usagePercent: number
    }
    timestamp: number
    recommendation?: 'switch-to-basic' | 'gc' | 'none'
  }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: {
      pressure: 'low' | 'moderate' | 'high' | 'critical'
      usage: {
        heapUsed: number
        heapTotal: number
        external: number
        rss: number
        heapUsedMB: number
        heapTotalMB: number
        rssMB: number
        usagePercent: number
      }
      timestamp: number
      recommendation?: 'switch-to-basic' | 'gc' | 'none'
    }) => callback(event)
    ipcRenderer.on('memory:pressure', handler)
    return () => ipcRenderer.removeListener('memory:pressure', handler)
  }
}

export const acpApi = {
  loadConfig: (workspacePath: string): Promise<string[]> =>
    ipcRenderer.invoke('acp:loadConfig', workspacePath),
  startAgent: (agentName: string, workspacePath: string): Promise<void> =>
    ipcRenderer.invoke('acp:startAgent', agentName, workspacePath),
  stopAgent: (agentName: string): Promise<void> =>
    ipcRenderer.invoke('acp:stopAgent', agentName),
  prompt: (agentName: string, text: string): Promise<{ stopReason: string }> =>
    ipcRenderer.invoke('acp:prompt', agentName, text),
  cancel: (agentName: string): Promise<void> =>
    ipcRenderer.invoke('acp:cancel', agentName),
  permissionResponse: (requestId: string, outcome: { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string }): Promise<void> =>
    ipcRenderer.invoke('acp:permissionResponse', requestId, outcome),
  listRegistryAgents: (): Promise<Array<{ id: string; name: string; version: string; description?: string }>> =>
    ipcRenderer.invoke('acp:listRegistryAgents'),

  // 事件监听
  onMessageChunk: (callback: (data: { agentName: string; content: { type: string; text?: string } }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; content: { type: string; text?: string } }) => callback(data)
    ipcRenderer.on('acp:messageChunk', handler)
    return () => ipcRenderer.removeListener('acp:messageChunk', handler)
  },
  onToolCall: (callback: (data: { agentName: string; toolCallId: string; title: string; kind?: string; status?: string; content?: unknown[]; locations?: unknown[] }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; toolCallId: string; title: string; kind?: string; status?: string; content?: unknown[]; locations?: unknown[] }) => callback(data)
    ipcRenderer.on('acp:toolCall', handler)
    return () => ipcRenderer.removeListener('acp:toolCall', handler)
  },
  onToolCallUpdate: (callback: (data: { agentName: string; toolCallId: string; title?: string; kind?: string; status?: string; content?: unknown[]; locations?: unknown[] }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; toolCallId: string; title?: string; kind?: string; status?: string; content?: unknown[]; locations?: unknown[] }) => callback(data)
    ipcRenderer.on('acp:toolCallUpdate', handler)
    return () => ipcRenderer.removeListener('acp:toolCallUpdate', handler)
  },
  onPlan: (callback: (data: { agentName: string; entries: Array<{ content: string; priority: string; status: string }> }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; entries: Array<{ content: string; priority: string; status: string }> }) => callback(data)
    ipcRenderer.on('acp:plan', handler)
    return () => ipcRenderer.removeListener('acp:plan', handler)
  },
  onPromptComplete: (callback: (data: { agentName: string; stopReason: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; stopReason: string }) => callback(data)
    ipcRenderer.on('acp:promptComplete', handler)
    return () => ipcRenderer.removeListener('acp:promptComplete', handler)
  },
  onPermissionRequest: (callback: (data: { requestId: string; toolCall: { toolCallId?: string; title?: string; kind?: string; status?: string }; options: Array<{ optionId: string; name: string; kind: string }>; sessionId: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { requestId: string; toolCall: { toolCallId?: string; title?: string; kind?: string; status?: string }; options: Array<{ optionId: string; name: string; kind: string }>; sessionId: string }) => callback(data)
    ipcRenderer.on('acp:permissionRequest', handler)
    return () => ipcRenderer.removeListener('acp:permissionRequest', handler)
  },
  onAgentStatus: (callback: (data: { agentName: string; status: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; status: string }) => callback(data)
    ipcRenderer.on('acp:agentStatus', handler)
    return () => ipcRenderer.removeListener('acp:agentStatus', handler)
  },
  onProcessEvent: (callback: (data: { agentName: string; event: string; code?: number | null; signal?: string | null; message?: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { agentName: string; event: string; code?: number | null; signal?: string | null; message?: string }) => callback(data)
    ipcRenderer.on('acp:processEvent', handler)
    return () => ipcRenderer.removeListener('acp:processEvent', handler)
  }
}
