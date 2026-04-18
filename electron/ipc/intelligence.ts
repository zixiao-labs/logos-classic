import { ipcRenderer } from 'electron'
import type {
  Position,
  Range,
  CompletionResult,
  DefinitionLocation,
  ReferenceLocation,
  Diagnostic,
  HoverInfo,
  SignatureHelp,
  InlayHint,
  PrepareRenameResult,
  WorkspaceEdit,
  RefactorAction,
  LanguageServerStatus,
  IndexingProgress,
  AnalysisStatus,
  LSPServiceStatus
} from '../types/intelligence'

export const intelligenceApi = {
  // ============ 补全 ============
  getCompletions: (
    filePath: string,
    position: Position,
    triggerCharacter?: string
  ): Promise<CompletionResult> =>
    ipcRenderer.invoke('intelligence:completions', filePath, position, triggerCharacter),

  // ============ 定义跳转 ============
  getDefinitions: (
    filePath: string,
    position: Position
  ): Promise<DefinitionLocation[]> =>
    ipcRenderer.invoke('intelligence:definitions', filePath, position),

  // ============ 查找引用 ============
  getReferences: (
    filePath: string,
    position: Position,
    includeDeclaration?: boolean
  ): Promise<ReferenceLocation[]> =>
    ipcRenderer.invoke('intelligence:references', filePath, position, includeDeclaration),

  // ============ 诊断信息 ============
  getDiagnostics: (filePath: string): Promise<Diagnostic[]> =>
    ipcRenderer.invoke('intelligence:diagnostics', filePath),

  // ============ 悬停信息 ============
  getHover: (
    filePath: string,
    position: Position
  ): Promise<HoverInfo | null> =>
    ipcRenderer.invoke('intelligence:hover', filePath, position),

  // ============ 签名帮助 ============
  getSignatureHelp: (
    filePath: string,
    position: Position,
    triggerCharacter?: string
  ): Promise<SignatureHelp | null> =>
    ipcRenderer.invoke('intelligence:signatureHelp', filePath, position, triggerCharacter),

  // ============ 内联提示 ============
  getInlayHints: (
    filePath: string,
    range: Range
  ): Promise<InlayHint[]> =>
    ipcRenderer.invoke('intelligence:inlayHints', filePath, range),

  // ============ 重命名 ============
  prepareRename: (
    filePath: string,
    position: Position
  ): Promise<PrepareRenameResult | null> =>
    ipcRenderer.invoke('intelligence:prepareRename', filePath, position),

  rename: (
    filePath: string,
    position: Position,
    newName: string
  ): Promise<WorkspaceEdit | null> =>
    ipcRenderer.invoke('intelligence:rename', filePath, position, newName),

  // ============ 重构 ============
  getRefactorActions: (
    filePath: string,
    range: Range
  ): Promise<RefactorAction[]> =>
    ipcRenderer.invoke('intelligence:refactorActions', filePath, range),

  applyRefactor: (
    filePath: string,
    range: Range,
    actionKind: string
  ): Promise<WorkspaceEdit | null> =>
    ipcRenderer.invoke('intelligence:applyRefactor', filePath, range, actionKind),

  // ============ 文件同步 ============
  syncFile: (filePath: string, content: string, version: number): void =>
    ipcRenderer.send('intelligence:syncFile', filePath, content, version),

  closeFile: (filePath: string): void =>
    ipcRenderer.send('intelligence:closeFile', filePath),

  // ============ 项目管理 ============
  openProject: (rootPath: string): Promise<void> =>
    ipcRenderer.invoke('intelligence:openProject', rootPath),

  closeProject: (rootPath: string): Promise<void> =>
    ipcRenderer.invoke('intelligence:closeProject', rootPath),

  reloadProject: (rootPath: string): Promise<void> =>
    ipcRenderer.invoke('intelligence:reloadProject', rootPath),

  // ============ 语言服务器状态 ============
  getServerStatus: (language: string): Promise<LanguageServerStatus> =>
    ipcRenderer.invoke('intelligence:serverStatus', language),

  onServerStatusChange: (callback: (status: LanguageServerStatus) => void) => {
    const handler = (_: Electron.IpcRendererEvent, status: LanguageServerStatus) =>
      callback(status)
    ipcRenderer.on('intelligence:serverStatusChange', handler)
    return () => ipcRenderer.removeListener('intelligence:serverStatusChange', handler)
  },

  // ============ 索引进度 ============
  onIndexingProgress: (callback: (progress: IndexingProgress) => void) => {
    const handler = (_: Electron.IpcRendererEvent, progress: IndexingProgress) =>
      callback(progress)
    ipcRenderer.on('intelligence:indexingProgress', handler)
    return () => ipcRenderer.removeListener('intelligence:indexingProgress', handler)
  },

  // ============ 分析状态 ============
  onAnalysisStatus: (callback: (status: AnalysisStatus) => void) => {
    const handler = (_: Electron.IpcRendererEvent, status: AnalysisStatus) =>
      callback(status)
    ipcRenderer.on('intelligence:analysisStatus', handler)
    return () => ipcRenderer.removeListener('intelligence:analysisStatus', handler)
  },

  // ============ 服务状态 ============
  getServiceStatus: (): Promise<LSPServiceStatus> =>
    ipcRenderer.invoke('intelligence:serviceStatus'),

  onServiceStatusChange: (callback: (status: LSPServiceStatus) => void) => {
    const handler = (_: Electron.IpcRendererEvent, status: LSPServiceStatus) =>
      callback(status)
    ipcRenderer.on('intelligence:serviceStatusChange', handler)
    return () => ipcRenderer.removeListener('intelligence:serviceStatusChange', handler)
  },

  // ============ 智能模式切换 ============
  setMode: (mode: 'smart'): Promise<void> =>
    ipcRenderer.invoke('intelligence:setMode', mode),

  // ============ 混合模式: LSP 检测 ============
  detectLSPServers: (): Promise<{
    detectedLanguages: Array<{
      languageId: string
      serverName: string
      isInstalled: boolean
      binaryPath: string | null
    }>
  }> =>
    ipcRenderer.invoke('intelligence:detectLSPServers'),

  getHybridStatus: (): Promise<{
    installedServers: Array<{
      languageId: string
      serverName: string
      isInstalled: boolean
      binaryPath: string | null
    }>
  }> =>
    ipcRenderer.invoke('intelligence:getHybridStatus'),

  getExternalLspSetting: (languageId: string): Promise<{ enabled: boolean; prompted: boolean } | null> =>
    ipcRenderer.invoke('intelligence:getExternalLspSetting', languageId),

  setExternalLspSetting: (languageId: string, enabled: boolean, prompted: boolean): Promise<void> =>
    ipcRenderer.invoke('intelligence:setExternalLspSetting', languageId, enabled, prompted),

  onHybridStatusChange: (callback: (event: {
    languageId: string
    serverName: string
    status: string
    errorMessage?: string
  }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: {
      languageId: string
      serverName: string
      status: string
      errorMessage?: string
    }) => callback(event)
    ipcRenderer.on('intelligence:hybridStatusChange', handler)
    return () => ipcRenderer.removeListener('intelligence:hybridStatusChange', handler)
  },

  // ============ 项目分析 ============
  analyzeProject: (): Promise<{
    fileCount: number
    totalSize: number
    estimatedMemory: number
    hasComplexDependencies: boolean
    languages: string[]
  }> =>
    ipcRenderer.invoke('intelligence:analyzeProject'),

  // ============ 项目设置 ============
  getProjectSettings: (projectRoot: string): Promise<{
    preferredMode?: 'basic' | 'smart'
    autoSelect?: boolean
    smartModeThreshold?: {
      maxFiles?: number
      maxMemoryMB?: number
    }
    autoDowngrade?: boolean
  }> =>
    ipcRenderer.invoke('intelligence:getProjectSettings', projectRoot),

  saveProjectSettings: (projectRoot: string, settings: {
    preferredMode?: 'basic' | 'smart'
    autoSelect?: boolean
    smartModeThreshold?: {
      maxFiles?: number
      maxMemoryMB?: number
    }
    autoDowngrade?: boolean
  }): Promise<void> =>
    ipcRenderer.invoke('intelligence:saveProjectSettings', projectRoot, settings),

  loadMergedSettings: (projectRoot: string, globalSettings: {
    preferredMode?: 'basic' | 'smart'
    autoSelect?: boolean
    smartModeThreshold?: {
      maxFiles?: number
      maxMemoryMB?: number
    }
    autoDowngrade?: boolean
  }): Promise<{
    preferredMode?: 'basic' | 'smart'
    autoSelect?: boolean
    smartModeThreshold?: {
      maxFiles?: number
      maxMemoryMB?: number
    }
    autoDowngrade?: boolean
  }> =>
    ipcRenderer.invoke('intelligence:loadMergedSettings', projectRoot, globalSettings)
}
