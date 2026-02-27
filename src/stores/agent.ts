import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { AgentMessage, AgentToolCall, ClaudeStreamEvent } from '@/types/agent'

let _unsubEvent: (() => void) | null = null
let _unsubDone: (() => void) | null = null

export const useAgentStore = defineStore('agent', () => {
  const messages = ref<AgentMessage[]>([])
  const isStreaming = ref(false)
  const currentWorkspace = ref<string>('')

  const hasMessages = computed(() => messages.value.length > 0)

  function _nextId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  }

  function _getOrCreateAssistantMessage(claudeId: string): AgentMessage {
    const existing = messages.value.find(m => m.id === claudeId && m.role === 'assistant')
    if (existing) return existing
    const msg: AgentMessage = {
      id: claudeId,
      role: 'assistant',
      text: '',
      toolCalls: [],
      status: 'streaming'
    }
    messages.value.push(msg)
    return msg
  }

  function _applyStreamEvent(event: ClaudeStreamEvent): void {
    if (event.type === 'assistant' && event.message) {
      const m = _getOrCreateAssistantMessage(event.message.id)
      // Accumulate text from all text-type content blocks
      m.text = event.message.content
        .filter(b => b.type === 'text')
        .map(b => b.text ?? '')
        .join('')

      // Sync tool calls
      const toolBlocks = event.message.content.filter(b => b.type === 'tool_use')
      for (const tb of toolBlocks) {
        if (!tb.id || !tb.name) continue
        const existing = m.toolCalls.find(tc => tc.id === tb.id)
        if (existing) {
          existing.input = tb.input ?? {}
          existing.status = event.message.stop_reason ? 'done' : 'running'
        } else {
          const tc: AgentToolCall = {
            id: tb.id,
            name: tb.name,
            input: tb.input ?? {},
            status: 'running'
          }
          m.toolCalls.push(tc)
        }
      }

      if (event.message.stop_reason) {
        m.status = 'done'
        m.toolCalls.forEach(tc => { tc.status = 'done' })
      }
    }
  }

  function _setupListeners(): void {
    _unsubEvent = window.electronAPI.agent.onEvent((raw: unknown) => {
      _applyStreamEvent(raw as ClaudeStreamEvent)
    })
    _unsubDone = window.electronAPI.agent.onDone((result: { error: string | null }) => {
      isStreaming.value = false
      if (result.error) {
        // Mark last assistant message as error or add error message
        const last = messages.value.filter(m => m.role === 'assistant').at(-1)
        if (last && last.status === 'streaming') {
          last.status = 'error'
          last.error = result.error
        } else {
          messages.value.push({
            id: _nextId(),
            role: 'assistant',
            text: '',
            toolCalls: [],
            status: 'error',
            error: result.error
          })
        }
      }
    })
  }

  function _teardownListeners(): void {
    _unsubEvent?.()
    _unsubDone?.()
    _unsubEvent = null
    _unsubDone = null
  }

  async function sendMessage(
    workspaceFolder: string,
    text: string,
    agentSettings: {
      apiBaseUrl?: string
      apiKey?: string
      model?: string
      permissionMode?: string
      claudeExecutable?: string
    }
  ): Promise<void> {
    if (isStreaming.value) return

    currentWorkspace.value = workspaceFolder

    // Add user message immediately
    messages.value.push({
      id: _nextId(),
      role: 'user',
      text,
      toolCalls: [],
      status: 'done'
    })

    isStreaming.value = true

    // Re-register listeners each send so they are always fresh
    _teardownListeners()
    _setupListeners()

    // Fire-and-forget — done signal handled by onDone listener
    window.electronAPI.agent.sendMessage(workspaceFolder, text, agentSettings).catch(() => {
      // Error is forwarded via 'agent:done' channel; nothing to do here
    })
  }

  async function resetSession(workspaceFolder: string): Promise<void> {
    _teardownListeners()
    isStreaming.value = false
    messages.value = []
    await window.electronAPI.agent.resetSession(workspaceFolder)
  }

  function abort(): void {
    window.electronAPI.agent.abort()
    isStreaming.value = false
  }

  return {
    messages,
    isStreaming,
    currentWorkspace,
    hasMessages,
    sendMessage,
    resetSession,
    abort
  }
})
