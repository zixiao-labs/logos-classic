/**
 * 代码智能服务导出
 */


export {
  IntelligenceManager,
  getIntelligenceManager,
  destroyIntelligenceManager,
} from './IntelligenceManager.ts'

export { DiagnosticsManager } from './DiagnosticsManager.ts'

export {
  WasmLanguageService,
  getWasmLanguageService,
  destroyWasmLanguageService,
} from './WasmLanguageService.ts'

// Providers
export { CompletionProvider } from './providers/CompletionProvider.ts'
export { DefinitionProvider } from './providers/DefinitionProvider.ts'
export { ReferenceProvider } from './providers/ReferenceProvider.ts'
export { HoverProvider } from './providers/HoverProvider.ts'
export { DocumentSymbolProvider } from './providers/DocumentSymbolProvider.ts'
export { SignatureHelpProvider } from './providers/SignatureHelpProvider.ts'
export { RenameProvider } from './providers/RenameProvider.ts'
export { InlayHintsProvider } from './providers/InlayHintsProvider.ts'
