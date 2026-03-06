/**
 * WASM Language Server language definitions.
 * Defines languages exclusively served by the WASM LSP (not covered by daemon or IPC).
 */

/** Languages exclusively served by the WASM language server */
export const WASM_EXCLUSIVE_LANGUAGES = [
  'kotlin',
  'swift',
  'haskell',
  'zig',
  'csharp',
  'vue',
] as const

export type WasmExclusiveLanguage = typeof WASM_EXCLUSIVE_LANGUAGES[number]

/** File extension to WASM language ID mapping */
export const WASM_EXCLUSIVE_EXTENSION_MAP: Record<string, WasmExclusiveLanguage> = {
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.swift': 'swift',
  '.hs': 'haskell',
  '.lhs': 'haskell',
  '.zig': 'zig',
  '.cs': 'csharp',
  '.vue': 'vue',
}

/**
 * Check if a language ID is a WASM-exclusive language
 */
export function isWasmExclusiveLanguage(languageId: string): boolean {
  return (WASM_EXCLUSIVE_LANGUAGES as readonly string[]).includes(languageId)
}

/**
 * Check if a file path is a WASM-exclusive language (by extension)
 */
export function isWasmExclusiveFile(filePath: string): boolean {
  const lastDot = filePath.lastIndexOf('.')
  if (lastDot === -1 || lastDot === filePath.length - 1) return false
  const ext = filePath.substring(lastDot).toLowerCase()
  return WASM_EXCLUSIVE_EXTENSION_MAP[ext] !== undefined
}

/**
 * Get WASM language ID from file path
 */
export function getWasmLanguageId(filePath: string): WasmExclusiveLanguage | null {
  const lastDot = filePath.lastIndexOf('.')
  if (lastDot === -1 || lastDot === filePath.length - 1) return null
  const ext = filePath.substring(lastDot).toLowerCase()
  return WASM_EXCLUSIVE_EXTENSION_MAP[ext] ?? null
}
