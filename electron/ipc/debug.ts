import { ipcRenderer } from 'electron'
import type {
  DebugConfig,
  DebugSession,
  SessionState,
  BreakpointInfo,
  DebugThread,
  DebugStackFrame,
  DebugScope,
  DebugVariable,
  EvaluateResult,
  WatchExpression,
  DebugConsoleMessage,
  LaunchConfigFile,
  DataBreakpointAccessType,
  DataBreakpointInfoResult,
  DataBreakpoint,
  AdapterInstallInstructions,
  AdapterInfo,
  DetectedDebugger
} from '../types/debug'

export const debugApi = {
  // 会话管理
  startSession: (config: DebugConfig, workspaceFolder: string): Promise<{ success: boolean; data?: DebugSession; error?: string }> =>
    ipcRenderer.invoke('debug:startSession', config, workspaceFolder),

  stopSession: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:stopSession', sessionId),

  disconnectSession: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:disconnectSession', sessionId),

  restartSession: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:restartSession', sessionId),

  getSessions: (): Promise<{ success: boolean; data?: DebugSession[] }> =>
    ipcRenderer.invoke('debug:getSessions'),

  getActiveSession: (): Promise<{ success: boolean; data?: DebugSession }> =>
    ipcRenderer.invoke('debug:getActiveSession'),

  setActiveSession: (sessionId: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('debug:setActiveSession', sessionId),

  // 执行控制
  continue: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:continue', sessionId),

  pause: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:pause', sessionId),

  stepOver: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:stepOver', sessionId),

  stepInto: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:stepInto', sessionId),

  stepOut: (sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:stepOut', sessionId),

  restartFrame: (frameId: number, sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:restartFrame', frameId, sessionId),

  runToCursor: (filePath: string, line: number, sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:runToCursor', filePath, line, sessionId),

  stepIntoTarget: (targetId: number, sessionId?: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:stepIntoTarget', targetId, sessionId),

  getStepInTargets: (frameId: number, sessionId?: string): Promise<{ success: boolean; data?: Array<{ id: number; label: string; line?: number; column?: number }>; error?: string }> =>
    ipcRenderer.invoke('debug:getStepInTargets', frameId, sessionId),

  // 断点管理
  setBreakpoint: (
    filePath: string,
    line: number,
    options?: { condition?: string; hitCondition?: string; logMessage?: string }
  ): Promise<{ success: boolean; data?: BreakpointInfo; error?: string }> =>
    ipcRenderer.invoke('debug:setBreakpoint', filePath, line, options),

  removeBreakpoint: (breakpointId: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:removeBreakpoint', breakpointId),

  toggleBreakpoint: (breakpointId: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:toggleBreakpoint', breakpointId),

  toggleBreakpointAtLine: (filePath: string, line: number): Promise<{ success: boolean; data?: BreakpointInfo | null; error?: string }> =>
    ipcRenderer.invoke('debug:toggleBreakpointAtLine', filePath, line),

  getAllBreakpoints: (): Promise<{ success: boolean; data?: BreakpointInfo[] }> =>
    ipcRenderer.invoke('debug:getAllBreakpoints'),

  getBreakpointsForFile: (filePath: string): Promise<{ success: boolean; data?: BreakpointInfo[] }> =>
    ipcRenderer.invoke('debug:getBreakpointsForFile', filePath),

  editBreakpoint: (
    breakpointId: string,
    options: { condition?: string; hitCondition?: string; logMessage?: string }
  ): Promise<{ success: boolean; data?: BreakpointInfo; error?: string }> =>
    ipcRenderer.invoke('debug:editBreakpoint', breakpointId, options),

  // 异常断点
  setExceptionBreakpoints: (
    filters: string[],
    filterOptions?: Array<{ filterId: string; condition?: string }>,
    sessionId?: string
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:setExceptionBreakpoints', filters, filterOptions, sessionId),

  // 函数断点
  setFunctionBreakpoints: (
    breakpoints: Array<{ name: string; condition?: string; hitCondition?: string }>,
    sessionId?: string
  ): Promise<{ success: boolean; data?: Array<{ verified: boolean; message?: string }>; error?: string }> =>
    ipcRenderer.invoke('debug:setFunctionBreakpoints', breakpoints, sessionId),

  // 调试控制台自动补全
  completions: (
    text: string,
    column: number,
    frameId?: number,
    sessionId?: string
  ): Promise<{ success: boolean; data?: Array<{ label: string; text?: string; type?: string }>; error?: string }> =>
    ipcRenderer.invoke('debug:completions', text, column, frameId, sessionId),

  getExceptionFilters: (sessionId?: string): Promise<{ success: boolean; data?: Array<{ filter: string; label: string; description?: string; default?: boolean; supportsCondition?: boolean; conditionDescription?: string }>; error?: string }> =>
    ipcRenderer.invoke('debug:getExceptionFilters', sessionId),

  // 变量和栈帧
  getThreads: (sessionId?: string): Promise<{ success: boolean; data?: DebugThread[]; error?: string }> =>
    ipcRenderer.invoke('debug:getThreads', sessionId),

  getStackTrace: (threadId: number, sessionId?: string): Promise<{ success: boolean; data?: DebugStackFrame[]; error?: string }> =>
    ipcRenderer.invoke('debug:getStackTrace', threadId, sessionId),

  getScopes: (frameId: number, sessionId?: string): Promise<{ success: boolean; data?: DebugScope[]; error?: string }> =>
    ipcRenderer.invoke('debug:getScopes', frameId, sessionId),

  getVariables: (variablesReference: number, sessionId?: string): Promise<{ success: boolean; data?: DebugVariable[]; error?: string }> =>
    ipcRenderer.invoke('debug:getVariables', variablesReference, sessionId),

  setVariable: (
    variablesReference: number,
    name: string,
    value: string,
    sessionId?: string
  ): Promise<{ success: boolean; data?: DebugVariable; error?: string }> =>
    ipcRenderer.invoke('debug:setVariable', variablesReference, name, value, sessionId),

  evaluate: (
    expression: string,
    frameId?: number,
    context?: 'watch' | 'repl' | 'hover',
    sessionId?: string
  ): Promise<{ success: boolean; data?: EvaluateResult; error?: string }> =>
    ipcRenderer.invoke('debug:evaluate', expression, frameId, context, sessionId),

  selectFrame: (frameId: number, sessionId?: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('debug:selectFrame', frameId, sessionId),

  // 监视表达式
  addWatch: (expression: string): Promise<{ success: boolean; data?: WatchExpression }> =>
    ipcRenderer.invoke('debug:addWatch', expression),

  removeWatch: (watchId: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('debug:removeWatch', watchId),

  refreshWatch: (watchId: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('debug:refreshWatch', watchId),

  refreshAllWatches: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('debug:refreshAllWatches'),

  getWatchExpressions: (): Promise<{ success: boolean; data?: WatchExpression[] }> =>
    ipcRenderer.invoke('debug:getWatchExpressions'),

  // 调试控制台
  executeInConsole: (command: string, sessionId?: string): Promise<{ success: boolean; data?: EvaluateResult; error?: string }> =>
    ipcRenderer.invoke('debug:executeInConsole', command, sessionId),

  // 启动配置
  readLaunchConfig: (workspaceFolder: string): Promise<{ success: boolean; data?: { config: LaunchConfigFile; source: 'logos' | 'vscode' | null }; error?: string }> =>
    ipcRenderer.invoke('debug:readLaunchConfig', workspaceFolder),

  writeLaunchConfig: (workspaceFolder: string, config: LaunchConfigFile): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:writeLaunchConfig', workspaceFolder, config),

  getDefaultLaunchConfig: (type: string, workspaceFolder: string): Promise<{ success: boolean; data?: DebugConfig }> =>
    ipcRenderer.invoke('debug:getDefaultLaunchConfig', type, workspaceFolder),

  autoGenerateConfigurations: (workspaceFolder: string): Promise<{ success: boolean; data?: DebugConfig[]; error?: string }> =>
    ipcRenderer.invoke('debug:autoGenerateConfigurations', workspaceFolder),

  importFromVSCode: (workspaceFolder: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:importFromVSCode', workspaceFolder),

  // 适配器管理
  getAvailableAdapters: (): Promise<{ success: boolean; data?: AdapterInfo[]; error?: string }> =>
    ipcRenderer.invoke('debug:getAvailableAdapters'),

  getInstalledAdapters: (): Promise<{ success: boolean; data?: AdapterInfo[]; error?: string }> =>
    ipcRenderer.invoke('debug:getInstalledAdapters'),

  detectDebuggers: (workspaceFolder: string): Promise<{ success: boolean; data?: DetectedDebugger[]; error?: string }> =>
    ipcRenderer.invoke('debug:detectDebuggers', workspaceFolder),

  // 活动文件管理
  setActiveFile: (filePath: string | null): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('debug:setActiveFile', filePath),

  getActiveFile: (): Promise<{ success: boolean; data?: string | null }> =>
    ipcRenderer.invoke('debug:getActiveFile'),

  // 数据断点 (Watchpoints)
  getDataBreakpointInfo: (
    variablesReference: number,
    name: string,
    frameId?: number,
    sessionId?: string
  ): Promise<{ success: boolean; data?: DataBreakpointInfoResult; error?: string }> =>
    ipcRenderer.invoke('debug:getDataBreakpointInfo', variablesReference, name, frameId, sessionId),

  addDataBreakpoint: (
    dataId: string,
    name: string,
    accessType?: DataBreakpointAccessType,
    sessionId?: string
  ): Promise<{ success: boolean; data?: DataBreakpoint; error?: string }> =>
    ipcRenderer.invoke('debug:addDataBreakpoint', dataId, name, accessType, sessionId),

  removeDataBreakpoint: (
    id: string,
    sessionId?: string
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('debug:removeDataBreakpoint', id, sessionId),

  getDataBreakpoints: (): Promise<{ success: boolean; data?: DataBreakpoint[] }> =>
    ipcRenderer.invoke('debug:getDataBreakpoints'),

  // 适配器安装指引
  getInstallInstructions: (
    type: string
  ): Promise<{ success: boolean; data?: AdapterInstallInstructions; error?: string }> =>
    ipcRenderer.invoke('debug:getInstallInstructions', type),

  // 事件监听
  onSessionCreated: (callback: (session: DebugSession) => void) => {
    const handler = (_: Electron.IpcRendererEvent, session: DebugSession) => callback(session)
    ipcRenderer.on('debug:sessionCreated', handler)
    return () => ipcRenderer.removeListener('debug:sessionCreated', handler)
  },

  onSessionStateChanged: (callback: (data: { sessionId: string; state: SessionState }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; state: SessionState }) => callback(data)
    ipcRenderer.on('debug:sessionStateChanged', handler)
    return () => ipcRenderer.removeListener('debug:sessionStateChanged', handler)
  },

  onSessionTerminated: (callback: (sessionId: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, sessionId: string) => callback(sessionId)
    ipcRenderer.on('debug:sessionTerminated', handler)
    return () => ipcRenderer.removeListener('debug:sessionTerminated', handler)
  },

  onStopped: (callback: (data: { sessionId: string; reason: string; threadId: number; allThreadsStopped?: boolean }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; reason: string; threadId: number; allThreadsStopped?: boolean }) => callback(data)
    ipcRenderer.on('debug:stopped', handler)
    return () => ipcRenderer.removeListener('debug:stopped', handler)
  },

  onContinued: (callback: (data: { sessionId: string; threadId: number; allThreadsContinued?: boolean }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; threadId: number; allThreadsContinued?: boolean }) => callback(data)
    ipcRenderer.on('debug:continued', handler)
    return () => ipcRenderer.removeListener('debug:continued', handler)
  },

  onBreakpointChanged: (callback: (breakpoint: BreakpointInfo) => void) => {
    const handler = (_: Electron.IpcRendererEvent, breakpoint: BreakpointInfo) => callback(breakpoint)
    ipcRenderer.on('debug:breakpointChanged', handler)
    return () => ipcRenderer.removeListener('debug:breakpointChanged', handler)
  },

  onBreakpointValidated: (callback: (breakpoint: BreakpointInfo) => void) => {
    const handler = (_: Electron.IpcRendererEvent, breakpoint: BreakpointInfo) => callback(breakpoint)
    ipcRenderer.on('debug:breakpointValidated', handler)
    return () => ipcRenderer.removeListener('debug:breakpointValidated', handler)
  },

  onBreakpointRemoved: (callback: (breakpointId: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, breakpointId: string) => callback(breakpointId)
    ipcRenderer.on('debug:breakpointRemoved', handler)
    return () => ipcRenderer.removeListener('debug:breakpointRemoved', handler)
  },

  onThreadsUpdated: (callback: (data: { sessionId: string; threads: DebugThread[] }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; threads: DebugThread[] }) => callback(data)
    ipcRenderer.on('debug:threadsUpdated', handler)
    return () => ipcRenderer.removeListener('debug:threadsUpdated', handler)
  },

  onFrameSelected: (callback: (data: { sessionId: string; frameId: number }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; frameId: number }) => callback(data)
    ipcRenderer.on('debug:frameSelected', handler)
    return () => ipcRenderer.removeListener('debug:frameSelected', handler)
  },

  onConsoleMessage: (callback: (data: { sessionId: string; message: DebugConsoleMessage }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; message: DebugConsoleMessage }) => callback(data)
    ipcRenderer.on('debug:consoleMessage', handler)
    return () => ipcRenderer.removeListener('debug:consoleMessage', handler)
  },

  onWatchAdded: (callback: (watch: WatchExpression) => void) => {
    const handler = (_: Electron.IpcRendererEvent, watch: WatchExpression) => callback(watch)
    ipcRenderer.on('debug:watchAdded', handler)
    return () => ipcRenderer.removeListener('debug:watchAdded', handler)
  },

  onWatchRemoved: (callback: (watchId: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, watchId: string) => callback(watchId)
    ipcRenderer.on('debug:watchRemoved', handler)
    return () => ipcRenderer.removeListener('debug:watchRemoved', handler)
  },

  onWatchUpdated: (callback: (watch: WatchExpression) => void) => {
    const handler = (_: Electron.IpcRendererEvent, watch: WatchExpression) => callback(watch)
    ipcRenderer.on('debug:watchUpdated', handler)
    return () => ipcRenderer.removeListener('debug:watchUpdated', handler)
  },

  onActiveSessionChanged: (callback: (sessionId: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, sessionId: string) => callback(sessionId)
    ipcRenderer.on('debug:activeSessionChanged', handler)
    return () => ipcRenderer.removeListener('debug:activeSessionChanged', handler)
  },

  onRunInTerminal: (callback: (data: { sessionId: string; terminalId: string; title: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { sessionId: string; terminalId: string; title: string }) => callback(data)
    ipcRenderer.on('debug:runInTerminal', handler)
    return () => ipcRenderer.removeListener('debug:runInTerminal', handler)
  }
}
