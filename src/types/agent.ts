/**
 * Agent Panel types — Claude Code integration via stream-json protocol
 */

/** A single content block within an assistant message */
export interface AgentContentBlock {
  type: 'text' | 'tool_use'
  /** Accumulated text (for text blocks, updated with each partial event) */
  text?: string
  /** Tool call id */
  id?: string
  /** Tool name (e.g. "Bash", "Read", "Edit") */
  name?: string
  /** Tool input (accumulated as streaming JSON) */
  input?: Record<string, unknown>
}

/** One message in the agent conversation */
export interface AgentMessage {
  id: string
  role: 'user' | 'assistant'
  /** Accumulated text content from all text blocks */
  text: string
  /** Tool call blocks (if any) */
  toolCalls: AgentToolCall[]
  status: 'pending' | 'streaming' | 'done' | 'error'
  error?: string
}

export interface AgentToolCall {
  id: string
  name: string
  input: Record<string, unknown>
  status: 'running' | 'done'
}

/** Raw event emitted by `claude --output-format stream-json` */
export interface ClaudeStreamEvent {
  type: 'system' | 'assistant' | 'user' | 'result' | 'error'
  subtype?: string
  /** For system/init: metadata about the session */
  session_id?: string
  cwd?: string
  model?: string
  tools?: string[]
  apiKeySource?: string
  /** For assistant events: the (partial) message */
  message?: {
    id: string
    role: string
    content: AgentContentBlock[]
    stop_reason: string | null
    model: string
    usage?: { input_tokens: number; output_tokens: number }
  }
  /** For result events */
  is_error?: boolean
  result?: string
  total_cost_usd?: number
  num_turns?: number
  /** For error events */
  error?: string
}

/** Settings passed from renderer when calling sendMessage */
export interface AgentCallSettings {
  apiBaseUrl?: string
  apiKey?: string
  model?: string
  permissionMode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk'
  claudeExecutable?: string
}

/** Settings stored in Logos settings */
export interface AgentSettings {
  /** Custom Anthropic API base URL (e.g. proxy). Empty = use default / env var */
  apiBaseUrl: string
  /** API key override. Empty = inherit from shell env (ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN) */
  apiKey: string
  /** Model alias or full model id */
  model: string
  /** Permission mode for the Claude Code process */
  permissionMode: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk'
  /** Path to claude executable override */
  claudeExecutable: string
}
