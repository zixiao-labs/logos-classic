import { ipcRenderer } from 'electron'
import type {
  LocalExtensionInfo,
  ExtensionHostState,
  ExtensionHostMessage,
  ExtensionDocumentPayload,
  ExtensionDocumentChangePayload,
  ExtensionRange,
  ExtensionCompletionRequest,
  ExtensionCompletionResult,
  ExtensionInlineCompletionRequest,
  ExtensionInlineCompletionResult,
  ExtensionHoverRequest,
  ExtensionHoverResult,
  ExtensionDefinitionRequest,
  ExtensionReferencesRequest,
  ExtensionLocation,
  ExtensionDocumentSymbol,
  ExtensionSignatureHelpRequest,
  ExtensionSignatureHelpResult,
  ExtensionRenameRequest,
  ExtensionWorkspaceEdit,
  ExtensionPrepareRenameResult,
  ExtensionCodeActionRequest,
  ExtensionCodeAction,
  ExtensionFormattingRequest,
  ExtensionRangeFormattingRequest,
  ExtensionOnTypeFormattingRequest,
  ExtensionTextEdit,
  ExtensionUiContributions,
  ExtensionWebviewResolveResult,
  ExtensionWebviewMessage,
  ExtensionWebviewHtml,
  ExtensionWebviewPanel,
  ExtensionStatusBarItem,
  ExtensionMarketplaceItem,
  WasmExtensionInfo,
  WasmActivationEvent,
  WasmNotificationPayload
} from '../types/extensions'

export const extensionsApi = {
  getRoot: (): Promise<string> => ipcRenderer.invoke('extensions:getRoot'),
  listLocal: (): Promise<LocalExtensionInfo[]> => ipcRenderer.invoke('extensions:listLocal'),
  installVsix: (vsixPath: string): Promise<LocalExtensionInfo> =>
    ipcRenderer.invoke('extensions:installVsix', vsixPath),
  installFromUrl: (url: string): Promise<LocalExtensionInfo> =>
    ipcRenderer.invoke('extensions:installFromUrl', url),
  uninstall: (extensionId: string): Promise<boolean> =>
    ipcRenderer.invoke('extensions:uninstall', extensionId),
  setEnabled: (extensionId: string, enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('extensions:setEnabled', extensionId, enabled),
  setTrusted: (extensionId: string, trusted: boolean): Promise<boolean> =>
    ipcRenderer.invoke('extensions:setTrusted', extensionId, trusted),
  setWorkspaceRoot: (rootPath: string | null): Promise<boolean> =>
    ipcRenderer.invoke('extensions:setWorkspaceRoot', rootPath),
  notifyDocumentOpen: (payload: ExtensionDocumentPayload): Promise<boolean> =>
    ipcRenderer.invoke('extensions:notifyDocumentOpen', payload),
  notifyDocumentChange: (payload: ExtensionDocumentChangePayload): Promise<boolean> =>
    ipcRenderer.invoke('extensions:notifyDocumentChange', payload),
  notifyDocumentClose: (payload: { uri: string }): Promise<boolean> =>
    ipcRenderer.invoke('extensions:notifyDocumentClose', payload),
  notifyActiveEditorChange: (payload: { uri: string | null; selection?: ExtensionRange }): Promise<boolean> =>
    ipcRenderer.invoke('extensions:notifyActiveEditorChange', payload),
  notifySelectionChange: (payload: { uri: string; selection: ExtensionRange }): Promise<boolean> =>
    ipcRenderer.invoke('extensions:notifySelectionChange', payload),
  provideCompletions: (payload: ExtensionCompletionRequest): Promise<ExtensionCompletionResult> =>
    ipcRenderer.invoke('extensions:provideCompletions', payload),
  provideInlineCompletions: (payload: ExtensionInlineCompletionRequest): Promise<ExtensionInlineCompletionResult> =>
    ipcRenderer.invoke('extensions:provideInlineCompletions', payload),
  provideHover: (payload: ExtensionHoverRequest): Promise<ExtensionHoverResult | null> =>
    ipcRenderer.invoke('extensions:provideHover', payload),
  provideDefinition: (payload: ExtensionDefinitionRequest): Promise<ExtensionLocation[]> =>
    ipcRenderer.invoke('extensions:provideDefinition', payload),
  provideReferences: (payload: ExtensionReferencesRequest): Promise<ExtensionLocation[]> =>
    ipcRenderer.invoke('extensions:provideReferences', payload),
  provideImplementation: (payload: ExtensionDefinitionRequest): Promise<ExtensionLocation[]> =>
    ipcRenderer.invoke('extensions:provideImplementation', payload),
  provideTypeDefinition: (payload: ExtensionDefinitionRequest): Promise<ExtensionLocation[]> =>
    ipcRenderer.invoke('extensions:provideTypeDefinition', payload),
  provideDeclaration: (payload: ExtensionDefinitionRequest): Promise<ExtensionLocation[]> =>
    ipcRenderer.invoke('extensions:provideDeclaration', payload),
  provideDocumentSymbols: (payload: { uri: string }): Promise<ExtensionDocumentSymbol[]> =>
    ipcRenderer.invoke('extensions:provideDocumentSymbols', payload),
  provideSignatureHelp: (payload: ExtensionSignatureHelpRequest): Promise<ExtensionSignatureHelpResult | null> =>
    ipcRenderer.invoke('extensions:provideSignatureHelp', payload),
  provideRenameEdits: (payload: ExtensionRenameRequest): Promise<ExtensionWorkspaceEdit | null> =>
    ipcRenderer.invoke('extensions:provideRenameEdits', payload),
  prepareRename: (payload: ExtensionDefinitionRequest): Promise<ExtensionPrepareRenameResult | null> =>
    ipcRenderer.invoke('extensions:prepareRename', payload),
  provideCodeActions: (payload: ExtensionCodeActionRequest): Promise<ExtensionCodeAction[]> =>
    ipcRenderer.invoke('extensions:provideCodeActions', payload),
  provideFormattingEdits: (payload: ExtensionFormattingRequest): Promise<ExtensionTextEdit[]> =>
    ipcRenderer.invoke('extensions:provideFormattingEdits', payload),
  provideRangeFormattingEdits: (payload: ExtensionRangeFormattingRequest): Promise<ExtensionTextEdit[]> =>
    ipcRenderer.invoke('extensions:provideRangeFormattingEdits', payload),
  provideOnTypeFormattingEdits: (payload: ExtensionOnTypeFormattingRequest): Promise<ExtensionTextEdit[]> =>
    ipcRenderer.invoke('extensions:provideOnTypeFormattingEdits', payload),
  provideTextDocumentContent: (payload: { uri: string }): Promise<string | null> =>
    ipcRenderer.invoke('extensions:provideTextDocumentContent', payload),
  listUiContributions: (): Promise<ExtensionUiContributions> =>
    ipcRenderer.invoke('extensions:listUiContributions'),
  resolveWebviewView: (payload: { viewId: string }): Promise<ExtensionWebviewResolveResult | null> =>
    ipcRenderer.invoke('extensions:resolveWebviewView', payload),
  postWebviewMessage: (payload: ExtensionWebviewMessage): Promise<boolean> =>
    ipcRenderer.invoke('extensions:postWebviewMessage', payload),
  disposeWebviewView: (payload: { handle: string }): Promise<boolean> =>
    ipcRenderer.invoke('extensions:disposeWebviewView', payload),
  disposeWebviewPanel: (payload: { handle: string }): Promise<boolean> =>
    ipcRenderer.invoke('extensions:disposeWebviewPanel', payload),
  executeCommand: (payload: { command: string; args?: unknown[] }): Promise<unknown> =>
    ipcRenderer.invoke('extensions:executeCommand', payload),
  marketplaceSearch: (query: string, size?: number): Promise<ExtensionMarketplaceItem[]> =>
    ipcRenderer.invoke('extensions:marketplaceSearch', query, size),
  openRoot: (): Promise<string> => ipcRenderer.invoke('extensions:openRoot'),
  getHostStatus: (): Promise<ExtensionHostState> => ipcRenderer.invoke('extensions:hostStatus'),
  startHost: (): Promise<ExtensionHostState> => ipcRenderer.invoke('extensions:hostStart'),
  stopHost: (): Promise<ExtensionHostState> => ipcRenderer.invoke('extensions:hostStop'),
  restartHost: (): Promise<ExtensionHostState> => ipcRenderer.invoke('extensions:hostRestart'),
  onHostStatus: (callback: (state: ExtensionHostState) => void) => {
    const handler = (_: Electron.IpcRendererEvent, state: ExtensionHostState) => callback(state)
    ipcRenderer.on('extensions:hostStatus', handler)
    return () => ipcRenderer.removeListener('extensions:hostStatus', handler)
  },
  onMessage: (callback: (payload: ExtensionHostMessage) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: ExtensionHostMessage) => callback(payload)
    ipcRenderer.on('extensions:message', handler)
    return () => ipcRenderer.removeListener('extensions:message', handler)
  },
  onWebviewMessage: (callback: (payload: ExtensionWebviewMessage) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: ExtensionWebviewMessage) => callback(payload)
    ipcRenderer.on('extensions:webviewMessage', handler)
    return () => ipcRenderer.removeListener('extensions:webviewMessage', handler)
  },
  onWebviewHtml: (callback: (payload: ExtensionWebviewHtml) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: ExtensionWebviewHtml) => callback(payload)
    ipcRenderer.on('extensions:webviewHtml', handler)
    return () => ipcRenderer.removeListener('extensions:webviewHtml', handler)
  },
  onWebviewPanel: (callback: (payload: ExtensionWebviewPanel) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: ExtensionWebviewPanel) => callback(payload)
    ipcRenderer.on('extensions:webviewPanel', handler)
    return () => ipcRenderer.removeListener('extensions:webviewPanel', handler)
  },
  onStatusBarItem: (callback: (payload: ExtensionStatusBarItem) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: ExtensionStatusBarItem) => callback(payload)
    ipcRenderer.on('extensions:statusBarItem', handler)
    return () => ipcRenderer.removeListener('extensions:statusBarItem', handler)
  }
}

export const wasmExtensionsApi = {
  // 列出已安装的WASM扩展
  list: (): Promise<WasmExtensionInfo[]> =>
    ipcRenderer.invoke('wasm-ext:list'),

  // 获取扩展详情
  get: (extensionId: string): Promise<WasmExtensionInfo | null> =>
    ipcRenderer.invoke('wasm-ext:get', extensionId),

  // 安装扩展
  install: (packagePath: string): Promise<{ success: boolean; extension?: WasmExtensionInfo; error?: string }> =>
    ipcRenderer.invoke('wasm-ext:install', packagePath),

  // 卸载扩展
  uninstall: (extensionId: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('wasm-ext:uninstall', extensionId),

  // 激活扩展
  activate: (extensionId: string, event?: WasmActivationEvent): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('wasm-ext:activate', extensionId, event),

  // 停用扩展
  deactivate: (extensionId: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('wasm-ext:deactivate', extensionId),

  // 授予权限
  grantPermission: (extensionId: string, permission: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('wasm-ext:grant-permission', extensionId, permission),

  // 撤销权限
  revokePermission: (extensionId: string, permission: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('wasm-ext:revoke-permission', extensionId, permission),

  // 获取权限风险级别
  getPermissionRiskLevel: (permission: string): Promise<'low' | 'medium' | 'high' | 'dangerous'> =>
    ipcRenderer.invoke('wasm-ext:permission-risk', permission),

  // 检查扩展是否有权限
  hasPermission: (extensionId: string, permission: string): Promise<boolean> =>
    ipcRenderer.invoke('wasm-ext:has-permission', extensionId, permission),

  // 监听WASM扩展通知
  onNotification: (callback: (payload: WasmNotificationPayload) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: WasmNotificationPayload) => callback(payload)
    ipcRenderer.on('wasm-extension:notification', handler)
    return () => ipcRenderer.removeListener('wasm-extension:notification', handler)
  }
}

export const feedbackApi = {
  collectState: (): Promise<Record<string, unknown>> =>
    ipcRenderer.invoke('feedback:collectState'),

  getGitHubIssueUrl: (repoPath: string): Promise<string | null> =>
    ipcRenderer.invoke('feedback:getGitHubIssueUrl', repoPath),

  captureHeapSnapshot: (): Promise<Record<string, unknown>> =>
    ipcRenderer.invoke('feedback:captureHeapSnapshot'),

  submitToSentry: (data: {
    message: string
    state: Record<string, unknown>
    heapSnapshot: Record<string, unknown>
  }): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('feedback:submitToSentry', data)
}
