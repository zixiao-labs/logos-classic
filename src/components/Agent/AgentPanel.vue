<template>
  <div class="agent-panel">
    <!-- Header -->
    <div class="agent-header">
      <span class="agent-title">Claude Code</span>
      <div class="agent-actions">
        <mdui-button-icon
          v-if="agentStore.isStreaming"
          title="中止生成"
          @click="agentStore.abort()"
        >
          <mdui-icon-stop></mdui-icon-stop>
        </mdui-button-icon>
        <mdui-button-icon
          title="新对话"
          :disabled="agentStore.isStreaming"
          @click="handleReset"
        >
          <mdui-icon-add-comment></mdui-icon-add-comment>
        </mdui-button-icon>
      </div>
    </div>

    <!-- Message list -->
    <div ref="messageListEl" class="agent-messages">
      <div v-if="!agentStore.hasMessages" class="agent-empty">
        <mdui-icon-smart-toy class="agent-empty-icon"></mdui-icon-smart-toy>
        <p>向 Claude 提问，它可以读写文件、运行命令、帮助调试</p>
      </div>

      <div
        v-for="msg in agentStore.messages"
        :key="msg.id"
        class="agent-message"
        :class="msg.role"
      >
        <!-- User bubble -->
        <div v-if="msg.role === 'user'" class="msg-bubble user-bubble">
          {{ msg.text }}
        </div>

        <!-- Assistant bubble -->
        <div v-else class="msg-bubble assistant-bubble">
          <!-- Error state -->
          <div v-if="msg.status === 'error'" class="msg-error">
            <mdui-icon-error-outline></mdui-icon-error-outline>
            <span>{{ msg.error || '生成失败' }}</span>
          </div>

          <!-- Tool calls -->
          <div
            v-for="tc in msg.toolCalls"
            :key="tc.id"
            class="tool-call"
            :class="tc.status"
          >
            <div class="tool-call-header" @click="toggleTool(tc.id)">
              <mdui-icon-terminal v-if="tc.name === 'Bash'" class="tool-icon"></mdui-icon-terminal>
              <mdui-icon-edit v-else-if="['Edit', 'Write', 'MultiEdit'].includes(tc.name)" class="tool-icon"></mdui-icon-edit>
              <mdui-icon-search v-else-if="['Grep', 'Glob', 'LS'].includes(tc.name)" class="tool-icon"></mdui-icon-search>
              <mdui-icon-code v-else class="tool-icon"></mdui-icon-code>
              <span class="tool-name">{{ tc.name }}</span>
              <span v-if="tc.status === 'running'" class="tool-running">
                <mdui-circular-progress class="tool-spinner"></mdui-circular-progress>
              </span>
              <mdui-icon-check v-else class="tool-done-icon"></mdui-icon-check>
            </div>
            <div v-if="expandedTools.has(tc.id)" class="tool-call-body">
              <pre class="tool-input">{{ formatToolInput(tc) }}</pre>
            </div>
          </div>

          <!-- Text content -->
          <div v-if="msg.text" class="msg-text" v-html="renderMarkdown(msg.text)"></div>

          <!-- Streaming cursor -->
          <span v-if="msg.status === 'streaming' && !msg.text" class="streaming-cursor">▌</span>
        </div>
      </div>

      <!-- Streaming indicator when no partial yet -->
      <div v-if="agentStore.isStreaming && !hasStreamingMessage" class="agent-thinking">
        <mdui-circular-progress class="thinking-spinner"></mdui-circular-progress>
        <span>Claude 正在思考…</span>
      </div>
    </div>

    <!-- Input area -->
    <div class="agent-input-area">
      <textarea
        ref="inputEl"
        v-model="inputText"
        class="agent-input"
        placeholder="向 Claude 发送消息（Enter 发送，Shift+Enter 换行）"
        :disabled="agentStore.isStreaming"
        rows="1"
        @keydown="handleKeydown"
        @input="autoResize"
      ></textarea>
      <mdui-button-icon
        class="send-btn"
        :disabled="!canSend"
        @click="handleSend"
        title="发送"
      >
        <mdui-icon-send></mdui-icon-send>
      </mdui-button-icon>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, reactive } from 'vue'
import { useAgentStore } from '@/stores/agent'
import { useSettingsStore } from '@/stores/settings'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import type { AgentToolCall } from '@/types/agent'

const agentStore = useAgentStore()
const settingsStore = useSettingsStore()
const fileExplorerStore = useFileExplorerStore()

const inputText = ref('')
const inputEl = ref<HTMLTextAreaElement | null>(null)
const messageListEl = ref<HTMLElement | null>(null)
const expandedTools = reactive(new Set<string>())

const canSend = computed(
  () => inputText.value.trim().length > 0 && !agentStore.isStreaming
)

const hasStreamingMessage = computed(() =>
  agentStore.messages.some(m => m.role === 'assistant' && m.status === 'streaming')
)

function toggleTool(id: string): void {
  if (expandedTools.has(id)) {
    expandedTools.delete(id)
  } else {
    expandedTools.add(id)
  }
}

function formatToolInput(tc: AgentToolCall): string {
  try {
    return JSON.stringify(tc.input, null, 2)
  } catch {
    return String(tc.input)
  }
}

function renderMarkdown(text: string): string {
  // Minimal inline markdown: code blocks and inline code
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/```([\s\S]*?)```/g, '<pre class="code-block"><code>$1</code></pre>')
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\n/g, '<br>')
}

function autoResize(): void {
  const el = inputEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 160) + 'px'
}

function handleKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    handleSend()
  }
}

async function handleSend(): Promise<void> {
  const text = inputText.value.trim()
  if (!text || agentStore.isStreaming) return

  inputText.value = ''
  await nextTick()
  autoResize()

  const workspace = fileExplorerStore.rootPath || ''
  if (!workspace) return

  const s = settingsStore.agent
  await agentStore.sendMessage(workspace, text, {
    apiBaseUrl: s.apiBaseUrl || undefined,
    apiKey: s.apiKey || undefined,
    model: s.model || undefined,
    permissionMode: s.permissionMode,
    claudeExecutable: s.claudeExecutable || undefined
  })
}

async function handleReset(): Promise<void> {
  const workspace = fileExplorerStore.rootPath || ''
  await agentStore.resetSession(workspace)
}

// Auto-scroll to bottom when messages update
watch(
  () => agentStore.messages.length,
  async () => {
    await nextTick()
    const el = messageListEl.value
    if (el) el.scrollTop = el.scrollHeight
  }
)

// Auto-scroll on streaming text updates
watch(
  () => agentStore.messages.map(m => m.text).join(''),
  async () => {
    await nextTick()
    const el = messageListEl.value
    if (el) el.scrollTop = el.scrollHeight
  }
)
</script>

<style scoped>
.agent-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--mdui-color-surface);
  color: var(--mdui-color-on-surface);
  font-size: 13px;
}

.agent-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--mdui-color-outline-variant);
  flex-shrink: 0;
}

.agent-title {
  font-weight: 600;
  font-size: 13px;
  color: var(--mdui-color-on-surface);
}

.agent-actions {
  display: flex;
  gap: 2px;
}

/* Messages */
.agent-messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.agent-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 100%;
  color: var(--mdui-color-on-surface-variant);
  text-align: center;
  padding: 0 16px;
}

.agent-empty-icon {
  font-size: 40px;
  opacity: 0.4;
}

.agent-message {
  display: flex;
  flex-direction: column;
}

.agent-message.user {
  align-items: flex-end;
}

.agent-message.assistant {
  align-items: flex-start;
}

.msg-bubble {
  max-width: 92%;
  border-radius: 10px;
  padding: 8px 12px;
  line-height: 1.5;
  word-break: break-word;
}

.user-bubble {
  background: var(--mdui-color-primary);
  color: var(--mdui-color-on-primary);
  white-space: pre-wrap;
}

.assistant-bubble {
  background: var(--mdui-color-surface-container);
  color: var(--mdui-color-on-surface);
  width: 100%;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.msg-error {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--mdui-color-error);
  font-size: 12px;
}

/* Tool calls */
.tool-call {
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 6px;
  overflow: hidden;
  font-size: 12px;
}

.tool-call-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  cursor: pointer;
  background: var(--mdui-color-surface-container-high);
  user-select: none;
}

.tool-call-header:hover {
  background: var(--mdui-color-surface-container-highest);
}

.tool-icon {
  font-size: 14px;
  color: var(--mdui-color-primary);
  flex-shrink: 0;
}

.tool-name {
  font-weight: 500;
  flex: 1;
  color: var(--mdui-color-on-surface);
}

.tool-running {
  margin-left: auto;
}

.tool-spinner {
  --mdui-circular-progress-size: 14px;
}

.tool-done-icon {
  font-size: 14px;
  color: var(--mdui-color-tertiary);
  margin-left: auto;
}

.tool-call-body {
  padding: 6px 8px;
  background: var(--mdui-color-surface);
}

.tool-input {
  margin: 0;
  font-size: 11px;
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--mdui-color-on-surface-variant);
  max-height: 200px;
  overflow-y: auto;
}

/* Text */
.msg-text {
  line-height: 1.6;
}

:deep(.code-block) {
  background: var(--mdui-color-surface-container-highest);
  border-radius: 4px;
  padding: 8px;
  overflow-x: auto;
  font-size: 12px;
  font-family: 'JetBrains Mono', monospace;
  margin: 4px 0;
}

:deep(.inline-code) {
  background: var(--mdui-color-surface-container-highest);
  border-radius: 3px;
  padding: 1px 4px;
  font-size: 12px;
  font-family: 'JetBrains Mono', monospace;
}

.streaming-cursor {
  animation: blink 1s step-end infinite;
  color: var(--mdui-color-primary);
}

@keyframes blink {
  50% { opacity: 0; }
}

/* Thinking indicator */
.agent-thinking {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--mdui-color-on-surface-variant);
  font-size: 12px;
  padding: 4px 0;
}

.thinking-spinner {
  --mdui-circular-progress-size: 16px;
}

/* Input area */
.agent-input-area {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  padding: 8px;
  border-top: 1px solid var(--mdui-color-outline-variant);
  flex-shrink: 0;
}

.agent-input {
  flex: 1;
  resize: none;
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  font-family: inherit;
  background: var(--mdui-color-surface-container);
  color: var(--mdui-color-on-surface);
  line-height: 1.4;
  min-height: 36px;
  max-height: 160px;
  overflow-y: auto;
  transition: border-color 0.15s;
}

.agent-input:focus {
  outline: none;
  border-color: var(--mdui-color-primary);
}

.agent-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.agent-input::placeholder {
  color: var(--mdui-color-on-surface-variant);
  opacity: 0.6;
}

.send-btn {
  flex-shrink: 0;
  margin-bottom: 2px;
}
</style>
