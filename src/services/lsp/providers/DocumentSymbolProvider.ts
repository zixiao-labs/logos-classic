/**
 * Document Symbol Provider (WASM only)
 * Provides document outline/symbols via the WASM language server.
 */

import * as monaco from 'monaco-editor'
import { getWasmLanguageService } from '../WasmLanguageService'

interface LspDocumentSymbol {
  name: string
  kind: number
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
  selectionRange: { start: { line: number; character: number }; end: { line: number; character: number } }
  children?: LspDocumentSymbol[]
}

export class DocumentSymbolProvider implements monaco.languages.DocumentSymbolProvider {
  async provideDocumentSymbols(
    model: monaco.editor.ITextModel,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.DocumentSymbol[]> {
    if (token.isCancellationRequested) return []

    const wasmService = getWasmLanguageService()
    if (!wasmService.isReady()) return []

    const filePath = model.uri.fsPath

    try {
      const symbols = await wasmService.getDocumentSymbols(filePath)
      if (token.isCancellationRequested) return []
      return this.convertSymbols(symbols)
    } catch (error) {
      console.error('DocumentSymbol error:', error)
      return []
    }
  }

  private convertSymbols(symbols: LspDocumentSymbol[]): monaco.languages.DocumentSymbol[] {
    return symbols.map(sym => ({
      name: sym.name,
      detail: '',
      kind: sym.kind as monaco.languages.SymbolKind,
      tags: [],
      range: new monaco.Range(
        sym.range.start.line + 1,
        sym.range.start.character + 1,
        sym.range.end.line + 1,
        sym.range.end.character + 1
      ),
      selectionRange: new monaco.Range(
        sym.selectionRange.start.line + 1,
        sym.selectionRange.start.character + 1,
        sym.selectionRange.end.line + 1,
        sym.selectionRange.end.character + 1
      ),
      children: sym.children ? this.convertSymbols(sym.children) : undefined,
    }))
  }
}
