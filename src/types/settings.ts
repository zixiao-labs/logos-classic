/**
 * 设置相关类型定义
 */

import type { EditorConfig } from './editor'

/** 编辑器设置 */
export interface EditorSettings {
  /** 字体大小 */
  fontSize: number
  /** Tab 大小 */
  tabSize: number
  /** 是否自动换行 */
  wordWrap: boolean
  /** 是否显示 minimap */
  minimap: boolean
  /** 是否自动保存 */
  autoSave: boolean
  /** 颜色主题 */
  colorTheme: 'lsp-dark' | 'lsp-light' | 'monokai' | 'github-dark'
}

/** CI/CD 提供者类型 */
export type CICDProvider = 'none' | 'github' | 'gitlab'

/** DevOps 设置 */
export interface DevOpsSettings {
  /** 当前使用的 CI/CD 提供者 */
  provider: CICDProvider
  /** GitHub Personal Access Token */
  githubToken: string
  /** GitHub OAuth Client ID (Device Flow) */
  githubOAuthClientId: string
  /** GitLab Personal Access Token */
  gitlabToken: string
  /** GitLab 服务器地址 (支持自托管) */
  gitlabUrl: string
  /** 构建完成通知 */
  buildNotifications: boolean
  /** Slack Webhook URL (用于发送通知) */
  slackWebhookUrl: string
}

/** 遥测设置 */
export interface TelemetrySettings {
  /** 是否已询问过用户 (首次启动时询问) */
  hasAsked: boolean
  /** 用户是否同意遥测 */
  enabled: boolean
}

/** LSP 设置 */
export interface LSPSettings {
  /** 是否已显示过 LSP Setup 提示 */
  hasShownSetup: boolean
  /** 智能模式: smart (全量索引 + LSP 协作) */
  mode: 'basic' | 'smart'
}

/** Agent (Claude Code) 设置 */
export interface AgentSettings {
  /** 自定义 Anthropic API 基础 URL（代理）。留空使用默认值或 ANTHROPIC_BASE_URL 环境变量 */
  apiBaseUrl: string
  /** API 密钥覆盖。留空则继承 shell 环境变量 ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN */
  apiKey: string
  /** 模型别名或完整模型 ID（如 "sonnet"、"claude-sonnet-4-6"）。留空使用 Claude Code 默认值 */
  model: string
  /** claude 进程的权限模式 */
  permissionMode: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk'
  /** claude 可执行文件路径覆盖。留空使用 PATH 中的 claude */
  claudeExecutable: string
}

/** 应用设置 */
export interface AppSettings {
  /** 编辑器设置 */
  editor: EditorSettings
  /** DevOps 设置 */
  devops: DevOpsSettings
  /** 遥测设置 */
  telemetry: TelemetrySettings
  /** LSP 设置 */
  lsp: LSPSettings
  /** Agent (Claude Code) 设置 */
  agent: AgentSettings
  /** 界面语言 */
  language: 'system' | 'zh-CN' | 'en-US'
}

/** 默认编辑器设置 */
export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontSize: 14,
  tabSize: 2,
  wordWrap: true,
  minimap: true,
  autoSave: true,
  colorTheme: 'lsp-dark'
}

/** 默认 DevOps 设置 */
export const DEFAULT_DEVOPS_SETTINGS: DevOpsSettings = {
  provider: 'none',
  githubToken: '',
  githubOAuthClientId: '',
  gitlabToken: '',
  gitlabUrl: 'https://gitlab.com',
  buildNotifications: true,
  slackWebhookUrl: ''
}

/** 默认遥测设置 */
export const DEFAULT_TELEMETRY_SETTINGS: TelemetrySettings = {
  hasAsked: false,
  enabled: false
}

/** 默认 LSP 设置 */
export const DEFAULT_LSP_SETTINGS: LSPSettings = {
  hasShownSetup: false,
  mode: 'smart'
}

/** 默认语言设置 */
export const DEFAULT_LANGUAGE: 'system' | 'zh-CN' | 'en-US' = 'system'

/** 默认 Agent 设置 */
export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  apiBaseUrl: '',
  apiKey: '',
  model: '',
  permissionMode: 'bypassPermissions',
  claudeExecutable: ''
}

/** 默认应用设置 */
export const DEFAULT_APP_SETTINGS: AppSettings = {
  editor: DEFAULT_EDITOR_SETTINGS,
  devops: DEFAULT_DEVOPS_SETTINGS,
  telemetry: DEFAULT_TELEMETRY_SETTINGS,
  lsp: DEFAULT_LSP_SETTINGS,
  agent: DEFAULT_AGENT_SETTINGS,
  language: DEFAULT_LANGUAGE
}

/**
 * 将 EditorSettings 转换为 Monaco EditorConfig
 */
export function toEditorConfig(settings: EditorSettings): Partial<EditorConfig> {
  return {
    fontSize: settings.fontSize,
    tabSize: settings.tabSize,
    wordWrap: settings.wordWrap ? 'on' : 'off',
    minimap: settings.minimap,
    theme: settings.colorTheme === 'lsp-light' ? 'lsp-light' : 'lsp-dark'
  }
}
