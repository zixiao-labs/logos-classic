/**
 * ACP (Agent Client Protocol) 相关类型定义
 */

/** acp.json 中的单个 agent server 配置 */
export interface AcpAgentServerConfig {
  command: string
  args?: string[]
  env?: Record<string, string>
}

/** acp.json 配置文件格式 */
export interface AcpConfig {
  agent_servers: Record<string, AcpAgentServerConfig>
}

/** 工具调用内容块 */
export interface AgentToolCallContent {
  type: 'content' | 'diff' | 'terminal'
  text?: string
  diff?: string
  terminal?: string
}

/** 工具调用位置 */
export interface AgentToolCallLocation {
  path: string
  line?: number | null
}

/** 工具调用 */
export interface AgentToolCall {
  toolCallId: string
  title: string
  kind?: 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'
  status?: 'pending' | 'in_progress' | 'completed' | 'failed'
  content?: AgentToolCallContent[]
  locations?: AgentToolCallLocation[]
}

/** 计划条目 */
export interface AgentPlanEntry {
  content: string
  priority: 'high' | 'medium' | 'low'
  status: 'pending' | 'in_progress' | 'completed'
}

/** 计划 */
export interface AgentPlan {
  entries: AgentPlanEntry[]
}

/** 聊天消息 */
export interface AgentMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  toolCalls: AgentToolCall[]
  plan?: AgentPlan
  status: 'pending' | 'streaming' | 'complete'
}

/** 权限选项 */
export interface AgentPermissionOption {
  optionId: string
  name: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}

/** 待处理的权限请求 */
export interface AgentPendingPermission {
  requestId: string
  toolCall: AgentToolCall
  options: AgentPermissionOption[]
}

/** Agent 服务器状态 */
export type AgentStatus = 'stopped' | 'starting' | 'running' | 'error'

/** Agent 服务器信息 */
export interface AgentInfo {
  name: string
  status: AgentStatus
}

/** Agent 设置 (存储在 AppSettings) */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AgentSettings {}
