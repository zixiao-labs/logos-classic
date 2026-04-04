/**
 * 补全 Provider
 * 支持多路径: IPC (TypeScript/JavaScript), Daemon (Rust 守护进程, 内部集成 LSP 代理), WASM
 */

import * as monaco from 'monaco-editor'
import { daemonService } from '@/services/language/DaemonLanguageService'
import { getWasmLanguageService } from '../WasmLanguageService'

export class CompletionProvider implements monaco.languages.CompletionItemProvider {
  triggerCharacters = ['.', '"', "'", '/', '@', '<', '{', '(']
  private mode: 'ipc' | 'daemon' | 'wasm'

  constructor(mode: 'ipc' | 'daemon' | 'wasm' = 'ipc') {
    this.mode = mode
  }

  async provideCompletionItems(
    model: monaco.editor.ITextModel,
    position: monaco.Position,
    context: monaco.languages.CompletionContext,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.CompletionList | null> {
    if (token.isCancellationRequested) return null

    const filePath = model.uri.fsPath

    try {
      if (this.mode === 'daemon') {
        return this.provideDaemonCompletions(model, filePath, position, token)
      } else if (this.mode === 'wasm') {
        return this.provideWasmCompletions(model, filePath, position, token)
      } else {
        return this.provideIpcCompletions(model, filePath, position, context, token)
      }
    } catch (error) {
      console.error('Completion error:', error)
      return null
    }
  }

  /** 根据当前位置计算词语替换范围（作为补全项没有明确 range 时的默认值） */
  private getWordRange(model: monaco.editor.ITextModel, position: monaco.Position): monaco.IRange {
    const word = model.getWordUntilPosition(position)
    return new monaco.Range(
      position.lineNumber,
      word.startColumn,
      position.lineNumber,
      word.endColumn
    )
  }

  private async provideIpcCompletions(
    model: monaco.editor.ITextModel,
    filePath: string,
    position: monaco.Position,
    context: monaco.languages.CompletionContext,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.CompletionList | null> {
    const pos = { line: position.lineNumber, column: position.column }
    const triggerChar = context.triggerCharacter

    const result = await window.electronAPI.intelligence.getCompletions(
      filePath,
      pos,
      triggerChar
    )

    if (token.isCancellationRequested) return null

    const wordRange = this.getWordRange(model, position)

    return {
      suggestions: result.suggestions.map(item => ({
        label: item.label,
        kind: item.kind as monaco.languages.CompletionItemKind,
        detail: item.detail,
        documentation: item.documentation
          ? typeof item.documentation === 'string'
            ? item.documentation
            : { value: item.documentation.value, isTrusted: item.documentation.isTrusted }
          : undefined,
        insertText: item.insertText,
        insertTextRules: item.insertTextRules as monaco.languages.CompletionItemInsertTextRule,
        sortText: item.sortText,
        filterText: item.filterText,
        preselect: item.preselect,
        range: item.range
          ? new monaco.Range(
              item.range.startLineNumber,
              item.range.startColumn,
              item.range.endLineNumber,
              item.range.endColumn
            )
          : wordRange,
      })),
      incomplete: result.incomplete ?? false,
    }
  }

  private async provideDaemonCompletions(
    model: monaco.editor.ITextModel,
    filePath: string,
    position: monaco.Position,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.CompletionList | null> {
    if (!daemonService.isInitialized()) return null

    // Daemon 使用 0-indexed 行列号，内部会合并第三方 LSP 结果
    const completions = await daemonService.getCompletions(
      filePath,
      position.lineNumber - 1,
      position.column - 1
    )

    if (token.isCancellationRequested) return null

    const wordRange = this.getWordRange(model, position)

    return {
      suggestions: completions.map(item => ({
        label: item.label,
        kind: item.kind as monaco.languages.CompletionItemKind,
        detail: item.detail,
        insertText: item.label,
        range: wordRange,
      })),
      incomplete: false,
    }
  }

  private async provideWasmCompletions(
    model: monaco.editor.ITextModel,
    filePath: string,
    position: monaco.Position,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.CompletionList | null> {
    const wasmService = getWasmLanguageService()
    if (!wasmService.isReady()) return null

    // WASM LSP uses 0-indexed line/character
    const completions = await wasmService.getCompletions(
      filePath,
      position.lineNumber - 1,
      position.column - 1
    )

    if (token.isCancellationRequested) return null

    const wordRange = this.getWordRange(model, position)

    return {
      suggestions: completions.map(item => ({
        label: item.label,
        kind: (item.kind ?? 1) as monaco.languages.CompletionItemKind,
        detail: item.detail,
        documentation: item.documentation
          ? typeof item.documentation === 'string'
            ? item.documentation
            : { value: item.documentation.value, isTrusted: true }
          : undefined,
        insertText: item.insertText ?? item.label,
        sortText: item.sortText,
        filterText: item.filterText,
        range: wordRange,
      })),
      incomplete: false,
    }
  }
}
