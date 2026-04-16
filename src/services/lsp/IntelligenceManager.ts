/**
 * 代码智能管理器
 * 负责管理 Monaco Editor 的代码智能功能
 *
 * 智能模式:
 * - Smart Mode: 使用自定义 IPC + Rust Daemon，并与 LSP 协作提供补充诊断
 */

import * as monaco from 'monaco-editor'
import { CompletionProvider } from './providers/CompletionProvider'
import { DefinitionProvider } from './providers/DefinitionProvider'
import { ReferenceProvider } from './providers/ReferenceProvider'
import { HoverProvider } from './providers/HoverProvider'
import { SignatureHelpProvider } from './providers/SignatureHelpProvider'
import { RenameProvider } from './providers/RenameProvider'
import { InlayHintsProvider } from './providers/InlayHintsProvider'
import { RefactorCodeActionProvider } from './providers/RefactorCodeActionProvider'
import { DocumentSymbolProvider } from './providers/DocumentSymbolProvider'
import { SemanticTokensProvider } from './providers/SemanticTokensProvider'
import { DiagnosticsManager } from './DiagnosticsManager'
import { getWasmLanguageService } from './WasmLanguageService'
import { daemonService } from '@/services/language/DaemonLanguageService'
import { isDaemonLanguage, isNativeLanguage, isWasmLanguage } from '@/services/language/utils'
import { WASM_EXCLUSIVE_LANGUAGES, WASM_EXCLUSIVE_EXTENSION_MAP } from '@/services/language/wasmLanguages'
import type { LanguageServerStatus } from '@/types/intelligence'

/** 智能模式 */
export type IntelligenceMode = 'smart'

/** Tier 1 语言 (TypeScript/JavaScript) - Smart 模式使用 IPC */
const TIER1_LANGUAGES = [
  'typescript',
  'javascript',
  'typescriptreact',
  'javascriptreact',
]

/** Daemon 语言 - Smart 模式使用 Rust Daemon (含外部 LSP 代理) */
const DAEMON_LANGUAGES = [
  'python',
  'go',
  'rust',
  'c',
  'cpp',
  'java',
  'vue',
]

/** 文件扩展名到语言 ID 的映射 */
const EXT_TO_LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescriptreact',
  '.js': 'javascript',
  '.jsx': 'javascriptreact',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.py': 'python',
  '.pyw': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.cc': 'cpp',
  '.hpp': 'cpp',
  '.hxx': 'cpp',
  '.hh': 'cpp',
  '.java': 'java',
  '.vue': 'vue',
  // WASM-exclusive languages (derived from single source of truth)
  ...WASM_EXCLUSIVE_EXTENSION_MAP,
}

export class IntelligenceManager {
  private static refactorCommandsRegistered = false

  private disposables: monaco.IDisposable[] = []
  private diagnosticsManager: DiagnosticsManager
  private projectRoot: string | null = null
  private fileVersions: Map<string, number> = new Map()
  private statusListenerCleanup: (() => void) | null = null
  private daemonDiagnosticsCleanup: (() => void) | null = null
  private daemonInitialized = false
  private wasmInitialized = false
  private volarPromptShown = false
  /** 已完成初始 pull 诊断的文件 URI，后续依赖 push 通知 */
  private initialDiagnosticsPulled: Set<string> = new Set()

  /** 当前模式 */
  private currentMode: IntelligenceMode = 'smart'

  /** 模式变更回调 */
  private modeChangeCallbacks: Array<(mode: IntelligenceMode) => void> = []

  constructor() {
    this.diagnosticsManager = new DiagnosticsManager()
    this.registerRefactorCommandsOnce()
  }

  private registerRefactorCommandsOnce(): void {
    if (IntelligenceManager.refactorCommandsRegistered) return
    IntelligenceManager.refactorCommandsRegistered = true

    const applyTextEdits = (uri: string, edits: Array<{ range: unknown; newText: string }>) => {
      const model = monaco.editor.getModel(monaco.Uri.file(uri))
      if (!model) return

      const monacoEdits = edits
        .map((e) => {
          const r = this.toMonacoRange(e.range)
          if (!r) return null
          return { range: r, text: e.newText }
        })
        .filter((e): e is { range: monaco.Range; text: string } => Boolean(e))
        // 倒序应用，避免 range 位移导致错位
        .sort((a, b) => {
          if (a.range.startLineNumber !== b.range.startLineNumber) return b.range.startLineNumber - a.range.startLineNumber
          return b.range.startColumn - a.range.startColumn
        })

      if (monacoEdits.length > 0) {
        model.pushEditOperations([], monacoEdits, () => null)
      }
    }

    const getActiveModelAndRange = (maybeUri?: monaco.Uri, maybeRange?: monaco.Range) => {
      const model = maybeUri ? monaco.editor.getModel(maybeUri) : null
      if (!model) return null
      const range = maybeRange ?? model.getFullModelRange()
      return { model, range }
    }

    monaco.editor.registerCommand('refactor.extractVariable', async (_accessor, uri: monaco.Uri, range: monaco.Range) => {
      if (!daemonService.isInitialized()) return
      const active = getActiveModelAndRange(uri, range)
      if (!active) return

      const variableName = window.prompt('变量名', 'newVariable')
      if (!variableName) return

      const filePath = active.model.uri.fsPath
      const result = await daemonService.extractVariable(
        filePath,
        active.range.startLineNumber - 1,
        active.range.startColumn - 1,
        active.range.endLineNumber - 1,
        active.range.endColumn - 1,
        variableName
      ) as { success?: boolean; edits?: Array<{ range: unknown; newText: string }>; error?: string }

      if (!result?.success || !result.edits) {
        if (result?.error) console.error('[Refactor] extractVariable failed:', result.error)
        return
      }

      applyTextEdits(filePath, result.edits)
    })

    monaco.editor.registerCommand('refactor.extractMethod', async (_accessor, uri: monaco.Uri, range: monaco.Range) => {
      if (!daemonService.isInitialized()) return
      const active = getActiveModelAndRange(uri, range)
      if (!active) return

      const methodName = window.prompt('方法名', 'newMethod')
      if (!methodName) return

      const filePath = active.model.uri.fsPath
      const result = await daemonService.extractMethod(
        filePath,
        active.range.startLineNumber - 1,
        active.range.startColumn - 1,
        active.range.endLineNumber - 1,
        active.range.endColumn - 1,
        methodName
      ) as { success?: boolean; edits?: Array<{ range: unknown; newText: string }>; error?: string }

      if (!result?.success || !result.edits) {
        if (result?.error) console.error('[Refactor] extractMethod failed:', result.error)
        return
      }

      applyTextEdits(filePath, result.edits)
    })

    monaco.editor.registerCommand('refactor.extractConstant', async (_accessor, uri: monaco.Uri, range: monaco.Range) => {
      // 暂时复用 extractVariable（由后端根据命名/语义决定是否生成 const）
      if (!daemonService.isInitialized()) return
      const active = getActiveModelAndRange(uri, range)
      if (!active) return

      const name = window.prompt('常量名', 'NEW_CONST')
      if (!name) return

      const filePath = active.model.uri.fsPath
      const result = await daemonService.extractVariable(
        filePath,
        active.range.startLineNumber - 1,
        active.range.startColumn - 1,
        active.range.endLineNumber - 1,
        active.range.endColumn - 1,
        name
      ) as { success?: boolean; edits?: Array<{ range: unknown; newText: string }>; error?: string }

      if (!result?.success || !result.edits) {
        if (result?.error) console.error('[Refactor] extractConstant failed:', result.error)
        return
      }

      applyTextEdits(filePath, result.edits)
    })

    monaco.editor.registerCommand('refactor.safeDelete', async (_accessor, uri: monaco.Uri, range: monaco.Range) => {
      if (!daemonService.isInitialized()) return
      const active = getActiveModelAndRange(uri, range)
      if (!active) return

      const filePath = active.model.uri.fsPath
      const analysis = await daemonService.canSafeDelete(
        filePath,
        active.range.startLineNumber - 1,
        active.range.startColumn - 1,
        active.range.endLineNumber - 1,
        active.range.endColumn - 1
      ) as { canDelete?: boolean; warnings?: string[]; error?: string }

      if (!analysis?.canDelete) {
        console.warn('[Refactor] safeDelete not allowed:', analysis?.error || analysis?.warnings?.join('\n') || 'unknown')
        return
      }

      const ok = window.confirm('确认安全删除？（将修改当前文件）')
      if (!ok) return

      const result = await daemonService.safeDelete(
        filePath,
        active.range.startLineNumber - 1,
        active.range.startColumn - 1,
        active.range.endLineNumber - 1,
        active.range.endColumn - 1
      ) as { success?: boolean; edits?: Array<{ range: unknown; newText: string }>; error?: string }

      if (!result?.success || !result.edits) {
        if (result?.error) console.error('[Refactor] safeDelete failed:', result.error)
        return
      }

      applyTextEdits(filePath, result.edits)
    })
  }

  private toMonacoRange(range: unknown): monaco.Range | null {
    // 支持两种形状：
    // 1) { startLine, startColumn, endLine, endColumn } (0-based or 1-based)
    // 2) { start: { line, character }, end: { line, character } } (0-based)
    if (!range || typeof range !== 'object') return null

    const r = range as Record<string, unknown>

    // Shape 1
    if (
      typeof r.startLine === 'number' &&
      typeof r.startColumn === 'number' &&
      typeof r.endLine === 'number' &&
      typeof r.endColumn === 'number'
    ) {
      // 约定 daemon 为 0-based；如果传入疑似 1-based（startLine=1 且 startColumn=1 很常见），也能正常工作
      const sl = r.startLine as number
      const sc = r.startColumn as number
      const el = r.endLine as number
      const ec = r.endColumn as number

      const startLineNumber = sl <= 0 ? sl + 1 : sl
      const startColumn = sc <= 0 ? sc + 1 : sc
      const endLineNumber = el <= 0 ? el + 1 : el
      const endColumn = ec <= 0 ? ec + 1 : ec

      return new monaco.Range(startLineNumber, startColumn, endLineNumber, endColumn)
    }

    // Shape 2
    const start = r.start as Record<string, unknown> | undefined
    const end = r.end as Record<string, unknown> | undefined
    if (
      start &&
      end &&
      typeof start.line === 'number' &&
      typeof start.character === 'number' &&
      typeof end.line === 'number' &&
      typeof end.character === 'number'
    ) {
      return new monaco.Range(
        (start.line as number) + 1,
        (start.character as number) + 1,
        (end.line as number) + 1,
        (end.character as number) + 1
      )
    }

    return null
  }

  /**
   * 获取当前模式
   */
  getMode(): IntelligenceMode {
    return this.currentMode
  }

  /**
   * 设置模式
   */
  async setMode(mode: IntelligenceMode): Promise<void> {
    if (mode === this.currentMode) return

    console.log(`[IntelligenceManager] Switching mode: ${this.currentMode} -> ${mode}`)

    // 清理当前模式的资源
    await this.cleanup()

    // 设置新模式
    this.currentMode = mode

    // 初始化新模式 (Smart Mode only)
    await this.initializeSmartMode()

    // 通知模式变更
    this.modeChangeCallbacks.forEach(cb => cb(mode))
  }

  /**
   * 监听模式变更
   */
  onModeChange(callback: (mode: IntelligenceMode) => void): () => void {
    this.modeChangeCallbacks.push(callback)
    return () => {
      const index = this.modeChangeCallbacks.indexOf(callback)
      if (index >= 0) {
        this.modeChangeCallbacks.splice(index, 1)
      }
    }
  }

  /**
   * 初始化代码智能服务 (默认使用 Smart 模式)
   */
  async initialize(): Promise<void> {
    await this.initializeSmartMode()
  }

  /**
   * 初始化 Smart 模式 (IPC + Daemon)
   */
  private async initializeSmartMode(): Promise<void> {
    console.log('[IntelligenceManager] Initializing Smart Mode (IPC + Daemon)')

    // 为 Tier 1 语言注册 IPC Provider
    for (const languageId of TIER1_LANGUAGES) {
      this.registerProvidersForLanguage(languageId, 'ipc')
    }

    // 监听服务器状态变化
    this.statusListenerCleanup = window.electronAPI.intelligence.onServerStatusChange(
      this.handleServerStatusChange.bind(this)
    )

    // 初始化 Daemon 服务（daemon 内部会自动启动第三方 LSP 代理）
    this.initializeDaemon().catch(error => {
      console.warn('[IntelligenceManager] Daemon initialization skipped:', error?.message || error)
    })

    // 检测已安装的第三方 LSP（用于 UI 状态展示）
    this.detectHybridLSPServers().catch((error: Error) => {
      console.warn('[IntelligenceManager] Hybrid LSP detection skipped:', error?.message || error)
    })

    // 初始化 WASM 语言服务 (non-blocking)
    this.initializeWasm().catch(error => {
      console.warn('[IntelligenceManager] WASM initialization skipped:', error?.message || error)
    })

    console.log('[IntelligenceManager] Smart Mode initialized')
  }

  /**
   * 异步初始化 Daemon 服务
   */
  private async initializeDaemon(): Promise<void> {
    try {
      await daemonService.initialize()
      this.daemonInitialized = true
      console.log('[IntelligenceManager] Daemon service initialized')

      // 为 Daemon 语言注册 Provider
      for (const languageId of DAEMON_LANGUAGES) {
        this.registerProvidersForLanguage(languageId, 'daemon')
      }

      // 监听 Daemon 推送的诊断通知 (textDocument/publishDiagnostics)
      this.setupDaemonDiagnostics()
    } catch (error) {
      console.error('[IntelligenceManager] Daemon service initialization failed:', error)
      this.daemonInitialized = false
    }
  }

  /**
   * 检测已安装的第三方 LSP 服务器，更新 store 状态
   * 先标记为 detected，再查询 daemon 获取真实运行状态
   */
  private async detectHybridLSPServers(): Promise<void> {
    try {
      const result = await window.electronAPI.intelligence.detectLSPServers()
      if (!result?.detectedLanguages) return

      const { useIntelligenceStore } = await import('@/stores/intelligence')
      const store = useIntelligenceStore()

      // 检测到已安装的二进制 → 标记为 detected（尚未启动进程）
      const servers = result.detectedLanguages
        .filter(lang => lang.isInstalled)
        .map(lang => ({
          languageId: lang.languageId,
          serverName: lang.serverName,
          status: 'detected' as const,
          capabilities: ['completions', 'diagnostics', 'hover', 'definition', 'references', 'rename'],
        }))

      store.setHybridServers(servers)
      console.log(`[IntelligenceManager] Detected ${servers.length} installed LSP servers`)

      // 查询 daemon 获取真实进程状态（daemon 按需 spawn）
      await this.syncHybridStatusFromDaemon(store)

      // Opt-in: 对检测到但未提示过的语言显示通知
      for (const server of servers) {
        this.promptExternalLspIfNeeded(server.languageId, server.serverName)
      }
    } catch (error) {
      console.warn('[IntelligenceManager] Failed to detect hybrid LSP servers:', error)
    }
  }

  /**
   * 如果用户尚未对该语言做出选择，显示 opt-in 通知
   */
  private async promptExternalLspIfNeeded(languageId: string, serverName: string): Promise<void> {
    try {
      // 检查项目设置是否已有记录
      const setting = await window.electronAPI.intelligence.getExternalLspSetting(languageId)
      if (setting?.prompted) return // 已经提示过

      // 显示 MDUI snackbar 提示用户
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mdui = require('mdui')
        mdui.snackbar({
          message: `${serverName} detected for ${languageId}. Enable for enhanced language features?`,
          action: 'Enable',
          closeable: true,
          autoCloseDelay: 10000,
          onActionClick: async () => {
            await this.handleExternalLspChoice(languageId, true)
          },
          onClose: async () => {
            // 用户关闭但未点击 Enable → 记录为已提示但未启用
            await this.handleExternalLspChoice(languageId, false)
          },
        })
      } catch {
        // MDUI 不可用
        console.log(`[IntelligenceManager] External LSP "${serverName}" detected for ${languageId}. Enable via LSP Status Panel.`)
      }
    } catch {
      // 忽略错误
    }
  }

  /**
   * 处理用户对外部 LSP 的选择
   */
  private async handleExternalLspChoice(languageId: string, enabled: boolean): Promise<void> {
    try {
      // 持久化用户选择
      await window.electronAPI.intelligence.setExternalLspSetting(languageId, enabled, true)

      const daemon = window.electronAPI?.daemon
      if (enabled) {
        await daemon?.enableExternalLsp?.(languageId)
        console.log(`[IntelligenceManager] External LSP enabled for ${languageId}`)
      } else {
        await daemon?.disableExternalLsp?.(languageId)
        console.log(`[IntelligenceManager] External LSP declined for ${languageId}`)
      }

      // 更新 store 状态
      const { useIntelligenceStore } = await import('@/stores/intelligence')
      const store = useIntelligenceStore()
      store.updateHybridServerStatus(
        languageId,
        enabled ? 'running' : 'detected',
      )
    } catch (error) {
      console.error('[IntelligenceManager] Failed to set external LSP choice:', error)
    }
  }

  /**
   * 从 daemon 的 lsp_proxy 同步真实的外部 LSP 进程状态
   */
  private async syncHybridStatusFromDaemon(store: { updateHybridServerStatus: (languageId: string, status: 'detected' | 'starting' | 'running' | 'error' | 'stopped', errorMessage?: string) => void }): Promise<void> {
    try {
      const result = await window.electronAPI?.daemon?.getExternalLspStatus?.()
      if (!result?.servers) return

      for (const server of result.servers) {
        const status = server.status === 'running' ? 'running' as const : 'detected' as const
        store.updateHybridServerStatus(server.languageId, status)
      }
    } catch {
      // daemon 可能尚未启动，忽略
    }
  }

  /**
   * 异步初始化 WASM 语言服务
   */
  private async initializeWasm(): Promise<void> {
    try {
      const wasmService = getWasmLanguageService()
      await wasmService.initialize()
      this.wasmInitialized = true
      console.log('[IntelligenceManager] WASM initialized')

      // 注册 WASM-exclusive 语言的 Provider
      for (const languageId of WASM_EXCLUSIVE_LANGUAGES) {
        this.registerProvidersForLanguage(languageId, 'wasm')
      }

      // 设置 WASM 诊断监听
      this.setupWasmDiagnostics()
    } catch (error) {
      console.error('[IntelligenceManager] WASM initialization failed:', error)
      this.wasmInitialized = false
    }
  }

  /**
   * 监听 WASM 诊断并应用到 Monaco models
   */
  private setupWasmDiagnostics(): void {
    const wasmService = getWasmLanguageService()
    wasmService.onDiagnostics((uri, diagnostics) => {
      const filePath = uri.replace('file://', '')
      const models = monaco.editor.getModels()
      const model = models.find(m => m.uri.fsPath === filePath)
      if (!model) return

      const markers: monaco.editor.IMarkerData[] = diagnostics.map(d => ({
        severity: this.lspSeverityToMonaco(d.severity),
        startLineNumber: d.range.start.line + 1,
        startColumn: d.range.start.character + 1,
        endLineNumber: d.range.end.line + 1,
        endColumn: d.range.end.character + 1,
        message: d.message,
        code: d.code?.toString(),
        source: d.source || 'wasm-lsp',
      }))

      monaco.editor.setModelMarkers(model, 'wasm-lsp', markers)
    })
  }

  /**
   * 监听 Daemon 推送的诊断通知 (textDocument/publishDiagnostics)
   * Daemon 在索引完成、跨文件分析等场景下会主动推送诊断更新
   */
  private setupDaemonDiagnostics(): void {
    this.daemonDiagnosticsCleanup = daemonService.onDiagnostics((params: unknown) => {
      const data = params as {
        uri?: string
        diagnostics?: Array<{
          range: { start: { line: number; character: number }; end: { line: number; character: number } }
          message: string
          severity?: number
          code?: string | number
          source?: string
        }>
      }

      if (!data?.uri || !data?.diagnostics) return

      // 将 file:// URI 转换为文件路径
      const filePath = data.uri.startsWith('file://') ? data.uri.replace('file://', '') : data.uri
      const models = monaco.editor.getModels()
      const model = models.find(m => m.uri.fsPath === filePath)
      if (!model) return

      // 仅处理 daemon 语言
      if (!this.isDaemonLanguage(filePath)) return

      // Vue 文件：抑制非 Volar 来源的诊断（避免 tree-sitter 假阳性）
      if (filePath.endsWith('.vue')) {
        const hasOnlyDaemonSource = data.diagnostics.every(
          d => !d.source || d.source === 'logos' || d.source === 'logos-daemon' || d.source === 'logos-parser'
        )
        if (hasOnlyDaemonSource && !this.isVolarRunning()) {
          return // Volar 未运行，抑制 daemon 自身的 Vue 诊断
        }
      }

      // LSP publishDiagnostics 格式: severity 为数字 (1=Error, 2=Warning, 3=Info, 4=Hint)
      // range 为 0-based
      const converted = data.diagnostics.map(d => ({
        range: {
          start: { line: d.range.start.line + 1, column: d.range.start.character + 1 },
          end: { line: d.range.end.line + 1, column: d.range.end.character + 1 }
        },
        message: d.message,
        severity: this.lspSeverityNumberToString(d.severity),
        code: d.code,
        source: d.source || 'logos-daemon',
      }))

      // 使用 'daemon-push' 来源，不覆盖 pull 来源的诊断
      this.diagnosticsManager.setDiagnosticsForSource(model, 'daemon-push', converted)
    })
  }

  /**
   * 将 LSP severity 数字转换为字符串
   */
  private lspSeverityNumberToString(severity?: number): 'error' | 'warning' | 'info' | 'hint' {
    switch (severity) {
      case 1: return 'error'
      case 2: return 'warning'
      case 3: return 'info'
      case 4: return 'hint'
      default: return 'error'
    }
  }

  /**
   * 刷新所有打开模型的诊断
   * 在索引完成后调用以消除误报
   */
  async refreshAllOpenDiagnostics(): Promise<void> {
    const models = monaco.editor.getModels()

    const tasks = models
      .filter(model => this.isSupported(model.uri.fsPath))
      .map(model => this.updateDiagnostics(model).catch(error => {
        console.warn('[IntelligenceManager] Failed to refresh diagnostics for', model.uri.fsPath, error)
      }))

    await Promise.all(tasks)
    console.log(`[IntelligenceManager] Refreshed diagnostics for ${tasks.length} open models`)
  }

  /**
   * 将 LSP severity (1-4) 转换为 Monaco MarkerSeverity
   */
  private lspSeverityToMonaco(severity?: number): monaco.MarkerSeverity {
    switch (severity) {
      case 1: return monaco.MarkerSeverity.Error
      case 2: return monaco.MarkerSeverity.Warning
      case 3: return monaco.MarkerSeverity.Info
      case 4: return monaco.MarkerSeverity.Hint
      default: return monaco.MarkerSeverity.Error
    }
  }

  /**
   * 获取当前项目根路径
   */
  getProjectRoot(): string | null {
    return this.projectRoot
  }

  /**
   * 打开项目
   */
  async openProject(rootPath: string): Promise<void> {
    this.projectRoot = rootPath

    // Smart 模式: 使用现有的 intelligence IPC
    await window.electronAPI.intelligence.openProject(rootPath)
  }

  /**
   * 关闭项目
   */
  async closeProject(): Promise<void> {
    if (this.projectRoot) {
      if (this.currentMode === 'smart') {
        await window.electronAPI.intelligence.closeProject(this.projectRoot)
      }
      this.projectRoot = null
    }
  }

  /**
   * 重新加载项目（关闭后重新打开，触发完整重新索引）
   */
  async reloadProject(): Promise<void> {
    const rootPath = this.projectRoot
    if (!rootPath) return

    await this.closeProject()
    await this.openProject(rootPath)
  }

  /**
   * 为指定语言注册所有 Provider (Smart 模式)
   */
  private registerProvidersForLanguage(languageId: string, mode: 'ipc' | 'daemon' | 'wasm'): void {
    // 补全 Provider
    this.disposables.push(
      monaco.languages.registerCompletionItemProvider(
        languageId,
        new CompletionProvider(mode)
      )
    )

    // 定义跳转 Provider
    this.disposables.push(
      monaco.languages.registerDefinitionProvider(
        languageId,
        new DefinitionProvider(mode)
      )
    )

    // 引用查找 Provider
    this.disposables.push(
      monaco.languages.registerReferenceProvider(
        languageId,
        new ReferenceProvider(mode)
      )
    )

    // 悬停提示 Provider
    this.disposables.push(
      monaco.languages.registerHoverProvider(
        languageId,
        new HoverProvider(mode)
      )
    )

    // 签名帮助 Provider (仅 IPC 模式支持)
    if (mode === 'ipc') {
      this.disposables.push(
        monaco.languages.registerSignatureHelpProvider(
          languageId,
          new SignatureHelpProvider()
        )
      )
    }

    // 重命名 Provider (WASM does not support rename)
    if (mode !== 'wasm') {
      this.disposables.push(
        monaco.languages.registerRenameProvider(
          languageId,
          new RenameProvider(mode)
        )
      )
    }

    // Code Action Provider for Refactoring (仅 Smart Mode 的 daemon 语言支持)
    if (mode === 'daemon') {
      this.disposables.push(
        monaco.languages.registerCodeActionProvider(
          languageId,
          new RefactorCodeActionProvider()
        )
      )
    }

    // 内联提示 Provider (仅 IPC 模式支持)
    if (mode === 'ipc') {
      this.disposables.push(
        monaco.languages.registerInlayHintsProvider(
          languageId,
          new InlayHintsProvider()
        )
      )
    }

    // Document Symbol Provider (仅 WASM 模式)
    if (mode === 'wasm') {
      this.disposables.push(
        monaco.languages.registerDocumentSymbolProvider(
          languageId,
          new DocumentSymbolProvider()
        )
      )
    }

    // Semantic Tokens Provider (仅 daemon 语言 — IPC 语言使用 Monaco 内置 TS worker)
    if (mode === 'daemon') {
      this.disposables.push(
        monaco.languages.registerDocumentSemanticTokensProvider(
          languageId,
          new SemanticTokensProvider(mode)
        )
      )
    }
  }

  /**
   * 同步文件内容到语言服务
   */
  syncFile(filePath: string, content: string): void {
    if (!this.isSupported(filePath)) return

    // WASM-exclusive languages: route to WASM service
    if (this.isWasmLanguage(filePath)) {
      if (this.wasmInitialized) {
        const wasmService = getWasmLanguageService()
        wasmService.updateDocument(filePath, content)
      }
      return
    }

    // Smart 模式: 使用原有逻辑
    if (this.isDaemonLanguage(filePath)) {
      if (this.daemonInitialized) {
        daemonService.updateDocument(filePath, content)
      }
    } else if (this.isNativeLanguage(filePath)) {
      const currentVersion = this.fileVersions.get(filePath) || 0
      const newVersion = currentVersion + 1
      this.fileVersions.set(filePath, newVersion)
      window.electronAPI.intelligence.syncFile(filePath, content, newVersion)
    }
  }

  /**
   * 打开文件
   */
  openFile(filePath: string, content: string): void {
    if (!this.isSupported(filePath)) return

    // Check for Volar when opening Vue files
    if (filePath.endsWith('.vue')) {
      this.checkVolarInstallation()
    }

    // WASM-exclusive languages: route to WASM service
    if (this.isWasmLanguage(filePath)) {
      if (this.wasmInitialized) {
        const ext = filePath.substring(filePath.lastIndexOf('.'))
        const languageId = EXT_TO_LANGUAGE[ext] || 'plaintext'
        const wasmService = getWasmLanguageService()
        wasmService.openDocument(filePath, content, languageId)
      }
      return
    }

    // Smart 模式: 使用 Daemon
    if (this.isDaemonLanguage(filePath) && this.daemonInitialized) {
      const ext = filePath.substring(filePath.lastIndexOf('.'))
      const languageId = EXT_TO_LANGUAGE[ext] || 'plaintext'
      daemonService.openDocument(filePath, content, languageId)
    }
  }

  /**
   * 关闭文件
   */
  closeFile(filePath: string): void {
    this.fileVersions.delete(filePath)

    // 清理初始 pull 追踪
    // 需要根据 filePath 找到对应的 URI 进行清理
    const models = monaco.editor.getModels()
    const model = models.find(m => m.uri.fsPath === filePath)
    if (model) {
      this.initialDiagnosticsPulled.delete(model.uri.toString())
    }

    // WASM-exclusive languages: route to WASM service
    if (this.isWasmLanguage(filePath)) {
      if (this.wasmInitialized) {
        const wasmService = getWasmLanguageService()
        wasmService.closeDocument(filePath)
      }
      return
    }

    // Smart 模式
    if (this.isDaemonLanguage(filePath)) {
      if (this.daemonInitialized) {
        daemonService.closeDocument(filePath)
      }
    } else {
      window.electronAPI.intelligence.closeFile(filePath)
    }
  }

  /**
   * 更新诊断信息
   */
  async updateDiagnostics(model: monaco.editor.ITextModel): Promise<void> {
    const filePath = model.uri.fsPath
    if (!this.isSupported(filePath)) return

    // Smart 模式
    try {
      if (this.isDaemonLanguage(filePath)) {
        if (this.daemonInitialized) {
          // Vue 文件：如果 Volar 未运行，不拉取诊断（避免假阳性）
          if (filePath.endsWith('.vue') && !this.isVolarRunning()) {
            return
          }

          // Daemon 现在主动推送诊断 (didOpen/didChange 后自动 publish)
          // 仍在首次打开时 pull 一次以确保立即显示诊断（push 可能稍有延迟）
          const uri = model.uri.toString()
          if (this.initialDiagnosticsPulled.has(uri)) {
            return // 后续依赖 push 通知更新
          }
          this.initialDiagnosticsPulled.add(uri)

          const diagnostics = await daemonService.getDiagnostics(filePath)
          const converted = diagnostics.map(d => ({
            range: {
              start: { line: d.range.startLine, column: d.range.startColumn },
              end: { line: d.range.endLine, column: d.range.endColumn }
            },
            message: d.message,
            severity: d.severity
          }))
          this.diagnosticsManager.setDiagnosticsForSource(model, 'daemon-pull', converted)
        }
      } else {
        const diagnostics = await window.electronAPI.intelligence.getDiagnostics(filePath)
        this.diagnosticsManager.setDiagnosticsForSource(model, 'native', diagnostics)
      }
    } catch (error) {
      console.error('Failed to update diagnostics:', error)
    }
  }

  /**
   * 检查文件是否支持代码智能
   */
  isSupported(filePath: string): boolean {
    const ext = filePath.substring(filePath.lastIndexOf('.'))
    return ext in EXT_TO_LANGUAGE
  }

  /**
   * 检查文件是否是 Daemon 语言
   */
  isDaemonLanguage(filePath: string): boolean {
    return isDaemonLanguage(filePath)
  }

  /**
   * 检查文件是否是原生语言 (TypeScript/JavaScript)
   */
  isNativeLanguage(filePath: string): boolean {
    return isNativeLanguage(filePath)
  }

  /**
   * 检查文件是否是 WASM-exclusive 语言
   */
  isWasmLanguage(filePath: string): boolean {
    return isWasmLanguage(filePath)
  }

  /**
   * 获取 Daemon 服务实例 (供 Provider 使用)
   */
  getDaemonService() {
    return this.daemonInitialized ? daemonService : null
  }

  /**
   * 获取文件的语言 ID
   */
  getLanguageId(filePath: string): string | null {
    const ext = filePath.substring(filePath.lastIndexOf('.'))
    return EXT_TO_LANGUAGE[ext] || null
  }

  /**
   * 处理服务器状态变化
   */
  private handleServerStatusChange(status: LanguageServerStatus): void {
    console.log(`Language server status: ${status.language} - ${status.status}`, status.message)
  }

  /**
   * 获取诊断管理器
   */
  getDiagnosticsManager(): DiagnosticsManager {
    return this.diagnosticsManager
  }

  /**
   * 清理资源
   */
  private async cleanup(): Promise<void> {
    // 清理所有 Provider
    this.disposables.forEach(d => d.dispose())
    this.disposables = []

    // 清理状态监听器
    if (this.statusListenerCleanup) {
      this.statusListenerCleanup()
      this.statusListenerCleanup = null
    }

    // 清理 daemon 诊断监听
    if (this.daemonDiagnosticsCleanup) {
      this.daemonDiagnosticsCleanup()
      this.daemonDiagnosticsCleanup = null
    }

    if (this.daemonInitialized) {
      daemonService.dispose()
      this.daemonInitialized = false
    }
    if (this.wasmInitialized) {
      const wasmService = getWasmLanguageService()
      wasmService.dispose()
      this.wasmInitialized = false
    }
  }

  /**
   * Check if Volar (Vue language server) is installed, prompt if not
   */
  private checkVolarInstallation(): void {
    if (this.volarPromptShown) return
    this.volarPromptShown = true

    // Ask the main process to check Volar installation via generic IPC
    const api = window.electronAPI as Record<string, unknown> | undefined
    const intelligence = api?.intelligence as Record<string, unknown> | undefined
    const checkFn = intelligence?.checkVolarInstalled as (() => Promise<boolean>) | undefined
    if (!checkFn) return

    checkFn().then((installed: boolean) => {
      if (!installed) {
        const msg = 'Vue language server (Volar) not found. For better Vue support, run: npm install -g @vue/language-server'
        console.warn('[Intelligence]', msg)
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const mdui = require('mdui')
          mdui.snackbar({
            message: msg,
            action: 'Dismiss',
          })
        } catch {
          // Fallback: just log
        }
      }
    }).catch(() => {
      // IPC not available — silently ignore
    })
  }

  /**
   * 检查 Volar (Vue LSP) 是否正在运行
   * 通过 intelligence store 中的 hybridServers 状态判断
   */
  private isVolarRunning(): boolean {
    try {
      // 避免循环依赖：动态获取 store
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { useIntelligenceStore } = require('@/stores/intelligence')
      const store = useIntelligenceStore()
      return store.hybridServers?.some(
        (s: { languageId: string; status: string }) =>
          s.languageId === 'vue' && s.status === 'running'
      ) ?? false
    } catch {
      return false
    }
  }

  /**
   * 销毁管理器
   */
  dispose(): void {
    this.cleanup()
    this.diagnosticsManager.dispose()
    this.closeProject()
    this.modeChangeCallbacks = []
  }
}

// 单例实例
let instance: IntelligenceManager | null = null

/**
 * 获取 IntelligenceManager 单例
 */
export function getIntelligenceManager(): IntelligenceManager {
  if (!instance) {
    instance = new IntelligenceManager()
  }
  return instance
}

/**
 * 销毁 IntelligenceManager 单例
 */
export function destroyIntelligenceManager(): void {
  if (instance) {
    instance.dispose()
    instance = null
  }
}
