/**
 * Main process i18n helper
 * Provides translation utilities for the Electron main process
 */

import { join } from 'path'
import { existsSync, readFileSync } from 'fs'

type LocaleMessages = Record<string, unknown>

let currentLocale = 'zh-CN'
let messages: LocaleMessages = {}

/**
 * Resolve the path to locale JSON files.
 * In development, they live at src/i18n/locales/.
 * In production (packaged), they are bundled inside the asar or resources.
 * We try multiple candidate paths and fall back gracefully.
 */
function resolveLocalePath(locale: string): string | null {
  // __dirname in the built electron main will be dist-electron/
  // In dev mode it is also dist-electron/ (vite-plugin-electron output)
  const candidates: string[] = [
    // dev: project root / src / i18n / locales
    join(__dirname, '../../src/i18n/locales', `${locale}.json`),
    join(__dirname, '../src/i18n/locales', `${locale}.json`),
    // prod: dist-electron/../dist/i18n or similar bundled paths
    join(__dirname, '../dist/i18n', `${locale}.json`),
    join(__dirname, 'i18n/locales', `${locale}.json`)
  ]

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

function loadMessages(locale: string): LocaleMessages {
  const filePath = resolveLocalePath(locale)
  if (!filePath) {
    // Fall back to zh-CN if locale file not found
    if (locale !== 'zh-CN') {
      const fallback = resolveLocalePath('zh-CN')
      if (fallback) {
        try {
          return JSON.parse(readFileSync(fallback, 'utf-8')) as LocaleMessages
        } catch {
          // ignore
        }
      }
    }
    return {}
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8')) as LocaleMessages
  } catch {
    return {}
  }
}

/**
 * Set the active locale for the main process.
 */
export function setLocale(locale: string): void {
  currentLocale = locale
  messages = loadMessages(locale)
}

/**
 * Get the current active locale.
 */
export function getLocale(): string {
  return currentLocale
}

/**
 * Get a translated string by dot-notation key.
 * Supports simple {param} interpolation.
 */
export function t(key: string, params?: Record<string, string>): string {
  const parts = key.split('.')
  let current: unknown = messages
  for (const part of parts) {
    if (current === null || typeof current !== 'object') {
      return key
    }
    current = (current as Record<string, unknown>)[part]
  }
  if (typeof current !== 'string') {
    return key
  }
  if (!params) {
    return current
  }
  return current.replace(/\{(\w+)\}/g, (_, name: string) => {
    return params[name] !== undefined ? params[name] : `{${name}}`
  })
}

// Initialize with default locale
setLocale(currentLocale)
