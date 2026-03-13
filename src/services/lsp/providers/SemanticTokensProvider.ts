/**
 * Semantic Tokens Provider
 * 支持多路径: IPC (TypeScript/JavaScript), Daemon (Rust 守护进程 + LSP 代理 + tree-sitter 回退)
 *
 * 为 Monaco Editor 提供语义高亮数据，使高亮与 LSP/daemon 分析同步。
 */

import * as monaco from 'monaco-editor'
import { daemonService } from '@/services/language/DaemonLanguageService'

/** LSP 标准 token 类型（与 daemon 的 semantic_tokens.rs TOKEN_TYPES 对应） */
const TOKEN_TYPES = [
  'comment',
  'keyword',
  'string',
  'number',
  'regexp',
  'type',
  'class',
  'interface',
  'enum',
  'enumMember',
  'function',
  'method',
  'macro',
  'variable',
  'parameter',
  'property',
  'namespace',
  'decorator',
  'operator',
]

const TOKEN_MODIFIERS = [
  'declaration',
  'definition',
  'readonly',
  'static',
  'deprecated',
  'async',
  'defaultLibrary',
]

export class SemanticTokensProvider implements monaco.languages.DocumentSemanticTokensProvider {
  private mode: 'ipc' | 'daemon' | 'wasm'

  constructor(mode: 'ipc' | 'daemon' | 'wasm' = 'daemon') {
    this.mode = mode
  }

  getLegend(): monaco.languages.SemanticTokensLegend {
    return {
      tokenTypes: TOKEN_TYPES,
      tokenModifiers: TOKEN_MODIFIERS,
    }
  }

  async provideDocumentSemanticTokens(
    model: monaco.editor.ITextModel,
    _lastResultId: string | null,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.SemanticTokens | null> {
    if (token.isCancellationRequested) return null

    const filePath = model.uri.fsPath

    try {
      if (this.mode === 'daemon') {
        return this.provideDaemonTokens(filePath, token)
      } else if (this.mode === 'ipc') {
        return this.provideIpcTokens(filePath, token)
      }
    } catch (error) {
      console.error('[SemanticTokensProvider] Error:', error)
    }

    return null
  }

  releaseDocumentSemanticTokens(): void {
    // No-op
  }

  /**
   * Daemon 模式: 请求 daemon 获取语义 tokens
   * daemon 内部会优先使用外部 LSP 的 semantic tokens,
   * 如果不可用则回退到 tree-sitter 的 token 映射
   */
  private async provideDaemonTokens(
    filePath: string,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.SemanticTokens | null> {
    if (!daemonService.isInitialized()) return null

    const result = await daemonService.getSemanticTokens(filePath)
    if (token.isCancellationRequested) return null
    if (!result?.data || result.data.length === 0) return null

    return {
      data: new Uint32Array(result.data),
    }
  }

  /**
   * IPC 模式 (TypeScript/JavaScript): 通过 intelligence IPC 获取
   * TypeScript 的 ts.getEncodedSemanticClassifications 可以提供语义分类
   */
  private async provideIpcTokens(
    _filePath: string,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.SemanticTokens | null> {
    // TypeScript/JavaScript 使用 Monaco 内置的语义高亮能力
    // 这里不需要额外处理，返回 null 让 Monaco 使用自己的 TypeScript worker
    if (token.isCancellationRequested) return null
    return null
  }
}
