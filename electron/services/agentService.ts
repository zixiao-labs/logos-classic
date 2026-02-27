/**
 * Agent Service — manages Claude Code subprocess sessions
 *
 * Each workspace folder gets its own conversation history (Claude Code persists
 * sessions in ~/.claude/ keyed by cwd). Subsequent messages in the same folder
 * resume the conversation via `--continue`.
 *
 * Protocol: `claude --print --output-format stream-json --include-partial-messages`
 * Events are line-delimited JSON forwarded to the renderer via IPC.
 */
import { spawn, ChildProcess } from 'child_process'
import { createInterface } from 'readline'
import type { ClaudeStreamEvent, AgentCallSettings } from '../../src/types/agent'

/** Minimum context per active generation request */
interface ActiveGeneration {
  process: ChildProcess
  workspaceFolder: string
  onEvent: (event: ClaudeStreamEvent) => void
  onDone: () => void
  onError: (err: Error) => void
}

/** Per-workspace session tracker */
interface SessionState {
  workspaceFolder: string
  /** Total messages sent (used to decide --continue flag) */
  messageCount: number
  /** Claude-assigned session id (from system/init event) */
  claudeSessionId?: string
}

const sessions = new Map<string, SessionState>()
let activeGeneration: ActiveGeneration | null = null

/**
 * Create or retrieve a session for the given workspace folder.
 * Returns a client-side session ID (== workspaceFolder, normalized).
 */
export function getOrCreateSession(workspaceFolder: string): string {
  const key = workspaceFolder
  if (!sessions.has(key)) {
    sessions.set(key, { workspaceFolder, messageCount: 0 })
  }
  return key
}

export function resetSession(workspaceFolder: string): void {
  sessions.delete(workspaceFolder)
}

export function abortActiveGeneration(): void {
  if (activeGeneration) {
    activeGeneration.process.kill('SIGTERM')
    activeGeneration = null
  }
}

/**
 * Send a message to Claude Code for the given workspace folder.
 * Streams ClaudeStreamEvents back via onEvent, calls onDone when finished.
 */
export async function sendMessage(
  workspaceFolder: string,
  message: string,
  settings: AgentCallSettings,
  onEvent: (event: ClaudeStreamEvent) => void
): Promise<void> {
  abortActiveGeneration()

  const session = sessions.get(workspaceFolder) ?? { workspaceFolder, messageCount: 0 }
  sessions.set(workspaceFolder, session)

  const isFirstMessage = session.messageCount === 0

  const claudeExe = settings.claudeExecutable || 'claude'
  const permissionMode = settings.permissionMode || 'bypassPermissions'

  // Build args: positional prompt goes last
  const args: string[] = []

  if (!isFirstMessage) {
    args.push('--continue')
  }

  args.push(
    '--print',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--permission-mode', permissionMode
  )

  if (settings.model) {
    args.push('--model', settings.model)
  }

  // Prompt is the positional argument (passed as separate array element, no shell injection risk)
  args.push(message)

  // Build env: inherit current process env, then apply overrides
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v
  }

  // Apply settings overrides for custom API endpoint
  if (settings.apiBaseUrl) {
    env.ANTHROPIC_BASE_URL = settings.apiBaseUrl
  }
  if (settings.apiKey) {
    env.ANTHROPIC_API_KEY = settings.apiKey
  }

  // Map ANTHROPIC_AUTH_TOKEN → ANTHROPIC_API_KEY for custom proxy setups
  // that use a non-standard variable name (common in .zshrc configurations)
  if (!env.ANTHROPIC_API_KEY && env.ANTHROPIC_AUTH_TOKEN) {
    env.ANTHROPIC_API_KEY = env.ANTHROPIC_AUTH_TOKEN
  }

  return new Promise<void>((resolve, reject) => {
    const proc = spawn(claudeExe, args, {
      cwd: workspaceFolder,
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const gen: ActiveGeneration = {
      process: proc,
      workspaceFolder,
      onEvent,
      onDone: resolve,
      onError: reject
    }
    activeGeneration = gen

    const rl = createInterface({ input: proc.stdout! })
    rl.on('line', (line) => {
      if (!line.trim()) return
      try {
        const event = JSON.parse(line) as ClaudeStreamEvent
        if (event.type === 'system' && event.session_id) {
          session.claudeSessionId = event.session_id
        }
        onEvent(event)
      } catch {
        // Skip non-JSON lines (e.g. debug output)
      }
    })

    let stderr = ''
    proc.stderr?.on('data', (data: Buffer) => {
      stderr += data.toString()
    })

    proc.on('close', (code) => {
      if (activeGeneration === gen) {
        activeGeneration = null
      }
      if (code === 0 || code === null) {
        session.messageCount++
        resolve()
      } else {
        const msg = stderr.trim() || `claude exited with code ${code}`
        reject(new Error(msg))
      }
    })

    proc.on('error', (err) => {
      if (activeGeneration === gen) {
        activeGeneration = null
      }
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new Error(`Claude Code CLI not found. Install it with: npm install -g @anthropic-ai/claude-code`))
      } else {
        reject(err)
      }
    })
  })
}
