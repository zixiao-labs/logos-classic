/**
 * i18n 国际化配置
 * 支持 zh-CN 和 en-US
 */

import { createI18n } from 'vue-i18n'
import zhCN from './locales/zh-CN.json'
import enUS from './locales/en-US.json'

export type SupportedLocale = 'zh-CN' | 'en-US'

const SUPPORTED_LOCALES: SupportedLocale[] = ['zh-CN', 'en-US']

/**
 * 检测初始语言
 * 优先级: localStorage 存储的语言设置 > 系统语言 > 默认 zh-CN
 */
function detectLocale(): SupportedLocale {
  // 先检查 localStorage 中保存的设置语言
  try {
    const saved = localStorage.getItem('lsp-ide-settings')
    if (saved) {
      const parsed = JSON.parse(saved) as { language?: string }
      if (parsed.language && parsed.language !== 'system') {
        const lang = parsed.language as SupportedLocale
        if (SUPPORTED_LOCALES.includes(lang)) {
          return lang
        }
      }
      // 若 language === 'system'，继续走系统检测
      if (parsed.language === 'system') {
        return detectSystemLocale()
      }
    }
  } catch {
    // ignore
  }
  return detectSystemLocale()
}

function detectSystemLocale(): SupportedLocale {
  const systemLang = navigator.language || 'zh-CN'
  if (systemLang.startsWith('zh')) {
    return 'zh-CN'
  }
  if (systemLang.startsWith('en')) {
    return 'en-US'
  }
  return 'zh-CN'
}

const messages = {
  'zh-CN': zhCN,
  'en-US': enUS
}

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(),
  fallbackLocale: 'zh-CN',
  messages
})

export { useI18n } from 'vue-i18n'
