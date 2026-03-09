/**
 * 能力路由元数据
 * 描述 daemon 内部的能力路由策略，用于 UI 展示
 * 实际路由在 Rust daemon 的 lsp_proxy 模块中执行
 */

/** 支持的能力类型 */
export type Capability =
  | 'completions'
  | 'diagnostics'
  | 'hover'
  | 'definition'
  | 'references'
  | 'rename'
  | 'signatureHelp'
  | 'codeActions'
  | 'refactoring'
  | 'callHierarchy'
  | 'impactAnalysis'

/** Provider 来源 */
export type ProviderSource = 'lsp' | 'daemon' | null

/** 路由条目 */
export interface RouteEntry {
  primary: ProviderSource
  fallback: ProviderSource
}

/**
 * 当第三方 LSP 可用时的路由表（daemon 内部实际执行）
 */
const HYBRID_ROUTE_TABLE: Record<Capability, RouteEntry> = {
  completions:    { primary: 'lsp',    fallback: 'daemon' },
  diagnostics:    { primary: 'lsp',    fallback: 'daemon' },
  hover:          { primary: 'lsp',    fallback: 'daemon' },
  definition:     { primary: 'lsp',    fallback: 'daemon' },
  references:     { primary: 'lsp',    fallback: 'daemon' },
  rename:         { primary: 'lsp',    fallback: 'daemon' },
  signatureHelp:  { primary: 'lsp',    fallback: 'daemon' },
  codeActions:    { primary: 'lsp',    fallback: 'daemon' },
  refactoring:    { primary: 'daemon', fallback: 'lsp'    },
  callHierarchy:  { primary: 'daemon', fallback: 'lsp'    },
  impactAnalysis: { primary: 'daemon', fallback: null      },
}

/**
 * 仅 daemon 时的路由表（无第三方 LSP）
 */
const DAEMON_ONLY_ROUTE_TABLE: Record<Capability, RouteEntry> = {
  completions:    { primary: 'daemon', fallback: null },
  diagnostics:    { primary: 'daemon', fallback: null },
  hover:          { primary: 'daemon', fallback: null },
  definition:     { primary: 'daemon', fallback: null },
  references:     { primary: 'daemon', fallback: null },
  rename:         { primary: 'daemon', fallback: null },
  signatureHelp:  { primary: 'daemon', fallback: null },
  codeActions:    { primary: 'daemon', fallback: null },
  refactoring:    { primary: 'daemon', fallback: null },
  callHierarchy:  { primary: 'daemon', fallback: null },
  impactAnalysis: { primary: 'daemon', fallback: null },
}

/**
 * 能力路由元数据服务
 * 跟踪哪些语言拥有第三方 LSP，提供路由信息给 UI
 */
export class CapabilityRouter {
  private hybridLanguages = new Set<string>()

  addHybridLanguage(languageId: string): void {
    this.hybridLanguages.add(languageId)
  }

  removeHybridLanguage(languageId: string): void {
    this.hybridLanguages.delete(languageId)
  }

  getRoute(languageId: string, capability: Capability): RouteEntry {
    if (this.hybridLanguages.has(languageId)) {
      return HYBRID_ROUTE_TABLE[capability]
    }
    return DAEMON_ONLY_ROUTE_TABLE[capability]
  }

  hasLSP(languageId: string): boolean {
    return this.hybridLanguages.has(languageId)
  }

  /** 获取指定语言中由 LSP 优先提供的能力列表 */
  getLSPCapabilities(languageId: string): Capability[] {
    if (!this.hybridLanguages.has(languageId)) return []
    return (Object.keys(HYBRID_ROUTE_TABLE) as Capability[]).filter(
      cap => HYBRID_ROUTE_TABLE[cap].primary === 'lsp'
    )
  }

  /** 获取指定语言中由 daemon 优先提供的能力列表 */
  getDaemonCapabilities(languageId: string): Capability[] {
    if (!this.hybridLanguages.has(languageId)) {
      return Object.keys(DAEMON_ONLY_ROUTE_TABLE) as Capability[]
    }
    return (Object.keys(HYBRID_ROUTE_TABLE) as Capability[]).filter(
      cap => HYBRID_ROUTE_TABLE[cap].primary === 'daemon'
    )
  }
}
