<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from 'vue'
import { useAgentStore } from '@/stores/agent'
import { useFileExplorerStore } from '@/stores/fileExplorer'

import '@mdui/icons/send.js'
import '@mdui/icons/stop.js'
import '@mdui/icons/refresh.js'
import '@mdui/icons/smart-toy.js'
import '@mdui/icons/expand-more.js'
import '@mdui/icons/expand-less.js'
import '@mdui/icons/check-circle.js'
import '@mdui/icons/error.js'
import '@mdui/icons/pending.js'
import '@mdui/icons/edit.js'
import '@mdui/icons/visibility.js'
import '@mdui/icons/delete.js'
import '@mdui/icons/search.js'
import '@mdui/icons/terminal.js'
import '@mdui/icons/psychology.js'
import '@mdui/icons/language.js'
import '@mdui/icons/swap-horiz.js'
import '@mdui/icons/more-horiz.js'
import '@mdui/icons/security.js'

const agentStore = useAgentStore()
const fileExplorerStore = useFileExplorerStore()

const inputText = ref('')
const messagesContainer = ref<HTMLElement | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const expandedToolCalls = ref<Set<string>>(new Set())

const workspacePath = computed(() => fileExplorerStore.rootPath || '')

// 加载配置
onMounted(async () => {
  if (workspacePath.value && !agentStore.configLoaded) {
    await agentStore.loadConfig(workspacePath.value)
  }
})

// 工作区变化时重新加载配置
watch(workspacePath, async (newPath) => {
  if (newPath) {
    await agentStore.loadConfig(newPath)
  }
})

// 自动滚动到底部（消息数量变化或流式内容更新时）
watch(
  () => {
    const msgs = agentStore.messages
    const last = msgs[msgs.length - 1]
    return `${msgs.length}:${last?.text?.length ?? 0}`
  },
  () => {
    nextTick(() => {
      if (messagesContainer.value) {
        messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
      }
    })
  }
)

const selectAgent = async (name: string) => {
  if (!workspacePath.value) return
  await agentStore.startAgent(name, workspacePath.value)
}

const handleSend = async () => {
  const text = inputText.value.trim()
  if (!text || agentStore.isStreaming) return
  inputText.value = ''
  await agentStore.sendPrompt(text)
}

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    handleSend()
  }
}

const handleCancel = () => {
  agentStore.cancel()
}

const handleNewChat = () => {
  agentStore.resetConversation()
}

const handlePermission = (requestId: string, optionId: string) => {
  agentStore.respondPermission(requestId, { outcome: 'selected', optionId })
}

const handleCancelPermission = (requestId: string) => {
  agentStore.respondPermission(requestId, { outcome: 'cancelled' })
}

const toggleToolCall = (toolCallId: string) => {
  if (expandedToolCalls.value.has(toolCallId)) {
    expandedToolCalls.value.delete(toolCallId)
  } else {
    expandedToolCalls.value.add(toolCallId)
  }
}

const toolKindIcon = (kind?: string): string => {
  switch (kind) {
    case 'read': return 'visibility'
    case 'edit': return 'edit'
    case 'delete': return 'delete'
    case 'search': return 'search'
    case 'execute': return 'terminal'
    case 'think': return 'psychology'
    case 'fetch': return 'language'
    case 'switch_mode': return 'swap-horiz'
    default: return 'more-horiz'
  }
}

const toolStatusClass = (status?: string): string => {
  switch (status) {
    case 'completed': return 'status-completed'
    case 'failed': return 'status-failed'
    case 'in_progress': return 'status-progress'
    default: return 'status-pending'
  }
}

const planStatusClass = (status: string): string => {
  switch (status) {
    case 'completed': return 'plan-completed'
    case 'in_progress': return 'plan-progress'
    default: return 'plan-pending'
  }
}

// 自适应 textarea 高度
const adjustTextarea = () => {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 150) + 'px'
}

onUnmounted(() => {
  agentStore._unsubscribeAll()
})
</script>

<template>
  <div class="agent-panel">
    <!-- 头部 -->
    <div class="panel-header">
      <span class="panel-title">AI 助手</span>
      <div class="header-actions">
        <mdui-button-icon
          v-if="agentStore.activeAgent && agentStore.activeAgentInfo?.status === 'running'"
          @click="handleNewChat"
          title="新对话"
        >
          <mdui-icon-refresh></mdui-icon-refresh>
        </mdui-button-icon>
      </div>
    </div>

    <!-- Agent 选择器 -->
    <div v-if="agentStore.hasAgents" class="agent-selector">
      <select
        class="agent-select"
        :value="agentStore.activeAgent || ''"
        @change="selectAgent(($event.target as HTMLSelectElement).value)"
      >
        <option value="" disabled>选择 Agent...</option>
        <option
          v-for="name in agentStore.agentNames"
          :key="name"
          :value="name"
        >
          {{ name }}
        </option>
      </select>
      <div v-if="agentStore.activeAgentInfo" class="agent-status">
        <span
          class="status-dot"
          :class="'status-' + agentStore.activeAgentInfo.status"
        ></span>
        <span class="status-text">{{ agentStore.activeAgentInfo.status }}</span>
      </div>
    </div>

    <!-- 空状态：无 agent 配置 -->
    <div v-if="!agentStore.hasAgents && agentStore.configLoaded" class="empty-state">
      <mdui-icon-smart-toy class="empty-icon"></mdui-icon-smart-toy>
      <p class="empty-title">未找到 Agent 配置</p>
      <p class="empty-desc">
        在项目根目录创建 <code>acp.json</code> 配置文件来添加 AI Agent 支持。
      </p>
    </div>

    <!-- 空状态：已选择 agent 但未开始 -->
    <div v-else-if="agentStore.hasAgents && !agentStore.activeAgent" class="empty-state">
      <mdui-icon-smart-toy class="empty-icon"></mdui-icon-smart-toy>
      <p class="empty-title">选择一个 Agent 开始</p>
      <p class="empty-desc">从上方下拉列表中选择要使用的 AI Agent。</p>
    </div>

    <!-- 消息列表 -->
    <div
      v-else
      ref="messagesContainer"
      class="messages-container"
    >
      <div
        v-for="message in agentStore.messages"
        :key="message.id"
        class="message"
        :class="'message-' + message.role"
      >
        <!-- 用户消息 -->
        <div v-if="message.role === 'user'" class="message-bubble user-bubble">
          <div class="message-text">{{ message.text }}</div>
        </div>

        <!-- 助手消息 -->
        <div v-else class="message-bubble assistant-bubble">
          <!-- 文本内容 -->
          <div v-if="message.text" class="message-text assistant-text">
            {{ message.text }}
            <span v-if="message.status === 'streaming'" class="streaming-cursor">▊</span>
          </div>

          <!-- 工具调用 -->
          <div
            v-for="tc in message.toolCalls"
            :key="tc.toolCallId"
            class="tool-call-card"
            :class="toolStatusClass(tc.status)"
          >
            <div class="tool-call-header" @click="toggleToolCall(tc.toolCallId)">
              <component :is="'mdui-icon-' + toolKindIcon(tc.kind)"></component>
              <span class="tool-call-title">{{ tc.title }}</span>
              <span class="tool-call-status-badge" :class="toolStatusClass(tc.status)">
                {{ tc.status || 'pending' }}
              </span>
              <mdui-icon-expand-less v-if="expandedToolCalls.has(tc.toolCallId)"></mdui-icon-expand-less>
              <mdui-icon-expand-more v-else></mdui-icon-expand-more>
            </div>
            <div v-if="expandedToolCalls.has(tc.toolCallId)" class="tool-call-content">
              <template v-if="tc.content && tc.content.length > 0">
                <div v-for="(block, idx) in tc.content" :key="idx" class="tool-content-block">
                  <pre v-if="block.text">{{ block.text }}</pre>
                  <pre v-else-if="block.diff" class="diff-content">{{ block.diff }}</pre>
                  <pre v-else-if="block.terminal" class="terminal-content">{{ block.terminal }}</pre>
                </div>
              </template>
              <div v-if="tc.locations && tc.locations.length > 0" class="tool-locations">
                <span v-for="(loc, idx) in tc.locations" :key="idx" class="tool-location">
                  {{ loc.path }}{{ loc.line ? ':' + loc.line : '' }}
                </span>
              </div>
            </div>
          </div>

          <!-- 计划 -->
          <div v-if="message.plan" class="plan-card">
            <div class="plan-header">计划</div>
            <div
              v-for="(entry, idx) in message.plan.entries"
              :key="idx"
              class="plan-entry"
              :class="planStatusClass(entry.status)"
            >
              <span class="plan-status-icon">
                <mdui-icon-check-circle v-if="entry.status === 'completed'"></mdui-icon-check-circle>
                <mdui-icon-pending v-else-if="entry.status === 'in_progress'"></mdui-icon-pending>
                <span v-else class="plan-pending-dot"></span>
              </span>
              <span class="plan-content">{{ entry.content }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 权限请求 -->
      <div v-if="agentStore.pendingPermission" class="permission-card">
        <div class="permission-header">
          <mdui-icon-security></mdui-icon-security>
          <span>需要权限</span>
        </div>
        <div class="permission-tool">
          {{ agentStore.pendingPermission.toolCall.title }}
        </div>
        <div class="permission-actions">
          <button
            v-for="option in agentStore.pendingPermission.options"
            :key="option.optionId"
            class="permission-btn"
            :class="'permission-' + option.kind"
            @click="handlePermission(agentStore.pendingPermission!.requestId, option.optionId)"
          >
            {{ option.name }}
          </button>
          <button
            class="permission-btn permission-cancel"
            @click="handleCancelPermission(agentStore.pendingPermission!.requestId)"
          >
            取消
          </button>
        </div>
      </div>
    </div>

    <!-- 输入区域 -->
    <div v-if="agentStore.activeAgent && agentStore.activeAgentInfo?.status === 'running'" class="input-area">
      <div class="input-row">
        <textarea
          ref="textareaRef"
          v-model="inputText"
          class="message-input"
          placeholder="输入消息..."
          rows="1"
          @keydown="handleKeydown"
          @input="adjustTextarea"
          :disabled="agentStore.isStreaming"
        ></textarea>
        <mdui-button-icon
          v-if="agentStore.isStreaming"
          class="send-btn"
          @click="handleCancel"
          title="停止"
        >
          <mdui-icon-stop></mdui-icon-stop>
        </mdui-button-icon>
        <mdui-button-icon
          v-else
          class="send-btn"
          @click="handleSend"
          :disabled="!inputText.trim()"
          title="发送"
        >
          <mdui-icon-send></mdui-icon-send>
        </mdui-button-icon>
      </div>
    </div>
  </div>
</template>

<style scoped>
.agent-panel {
  --agent-color-success: var(--mdui-color-tertiary, #4caf50);
  --agent-color-error: var(--mdui-color-error, #f44336);
  --agent-color-progress: var(--mdui-color-primary, #2196f3);
  --agent-color-warning: var(--mdui-color-secondary, #ff9800);
  --agent-color-muted: var(--mdui-color-outline, #9e9e9e);

  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  flex-shrink: 0;
}

.panel-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--mdui-color-on-surface);
}

.header-actions {
  display: flex;
  gap: 2px;
}

.agent-selector {
  padding: 0 12px 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.agent-select {
  flex: 1;
  background: var(--mdui-color-surface-container-low);
  color: var(--mdui-color-on-surface);
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 6px;
  padding: 6px 8px;
  font-size: 12px;
  outline: none;
  cursor: pointer;
}

.agent-select:focus {
  border-color: var(--mdui-color-primary);
}

.agent-select option {
  background: var(--mdui-color-surface-container);
  color: var(--mdui-color-on-surface);
}

.agent-status {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--mdui-color-on-surface-variant);
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.status-dot.status-running {
  background: var(--agent-color-success);
}

.status-dot.status-starting {
  background: var(--agent-color-warning);
}

.status-dot.status-stopped {
  background: var(--agent-color-muted);
}

.status-dot.status-error {
  background: var(--agent-color-error);
}

/* 空状态 */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 24px;
  text-align: center;
  gap: 8px;
}

.empty-icon {
  font-size: 48px;
  color: var(--mdui-color-on-surface-variant);
  opacity: 0.5;
}

.empty-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--mdui-color-on-surface);
  margin: 0;
}

.empty-desc {
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
  margin: 0;
  line-height: 1.5;
}

.empty-desc code {
  background: var(--mdui-color-surface-container);
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 11px;
}

/* 消息列表 */
.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.message {
  display: flex;
  flex-direction: column;
}

.message-bubble {
  max-width: 100%;
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 13px;
  line-height: 1.5;
  word-break: break-word;
}

.user-bubble {
  background: var(--mdui-color-primary);
  color: var(--mdui-color-on-primary);
  align-self: flex-end;
  border-bottom-right-radius: 4px;
}

.assistant-bubble {
  background: var(--mdui-color-surface-container-low);
  color: var(--mdui-color-on-surface);
  align-self: flex-start;
  border-bottom-left-radius: 4px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.assistant-text {
  white-space: pre-wrap;
}

.streaming-cursor {
  animation: blink 1s step-end infinite;
  opacity: 0.7;
}

@keyframes blink {
  50% { opacity: 0; }
}

/* 工具调用卡片 */
.tool-call-card {
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
  overflow: hidden;
}

.tool-call-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  cursor: pointer;
  font-size: 12px;
  background: var(--mdui-color-surface-container);
}

.tool-call-header:hover {
  background: var(--mdui-color-surface-container-high);
}

.tool-call-title {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-call-status-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  flex-shrink: 0;
}

.tool-call-status-badge.status-completed {
  background: color-mix(in srgb, var(--agent-color-success) 15%, transparent);
  color: var(--agent-color-success);
}

.tool-call-status-badge.status-failed {
  background: color-mix(in srgb, var(--agent-color-error) 15%, transparent);
  color: var(--agent-color-error);
}

.tool-call-status-badge.status-progress {
  background: color-mix(in srgb, var(--agent-color-progress) 15%, transparent);
  color: var(--agent-color-progress);
}

.tool-call-status-badge.status-pending {
  background: color-mix(in srgb, var(--agent-color-muted) 15%, transparent);
  color: var(--agent-color-muted);
}

.tool-call-content {
  padding: 8px;
  font-size: 11px;
  max-height: 200px;
  overflow-y: auto;
}

.tool-content-block pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-all;
  font-family: 'SF Mono', 'Fira Code', monospace;
  font-size: 11px;
  line-height: 1.4;
}

.diff-content {
  color: var(--mdui-color-on-surface-variant);
}

.terminal-content {
  color: var(--agent-color-success);
}

.tool-locations {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.tool-location {
  font-size: 10px;
  color: var(--mdui-color-primary);
  background: var(--mdui-color-surface-container);
  padding: 1px 6px;
  border-radius: 3px;
}

/* 计划卡片 */
.plan-card {
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
  padding: 8px;
}

.plan-header {
  font-size: 12px;
  font-weight: 600;
  color: var(--mdui-color-on-surface);
  margin-bottom: 6px;
}

.plan-entry {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 3px 0;
  font-size: 12px;
}

.plan-status-icon {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  font-size: 14px;
}

.plan-completed .plan-status-icon {
  color: var(--agent-color-success);
}

.plan-progress .plan-status-icon {
  color: var(--agent-color-progress);
}

.plan-pending-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1.5px solid var(--mdui-color-outline-variant);
  display: inline-block;
}

.plan-content {
  color: var(--mdui-color-on-surface);
  line-height: 1.4;
}

/* 权限请求卡片 */
.permission-card {
  border: 1px solid var(--mdui-color-tertiary);
  border-radius: 10px;
  padding: 12px;
  background: var(--mdui-color-surface-container);
}

.permission-header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--mdui-color-tertiary);
  margin-bottom: 6px;
}

.permission-tool {
  font-size: 12px;
  color: var(--mdui-color-on-surface);
  margin-bottom: 8px;
  padding: 4px 8px;
  background: var(--mdui-color-surface-container-low);
  border-radius: 4px;
}

.permission-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.permission-btn {
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  border: 1px solid var(--mdui-color-outline-variant);
  background: var(--mdui-color-surface-container-low);
  color: var(--mdui-color-on-surface);
  cursor: pointer;
}

.permission-btn:hover {
  background: var(--mdui-color-surface-container-high);
}

.permission-btn.permission-allow_once,
.permission-btn.permission-allow_always {
  background: var(--mdui-color-primary);
  color: var(--mdui-color-on-primary);
  border-color: var(--mdui-color-primary);
}

.permission-btn.permission-reject_once,
.permission-btn.permission-reject_always {
  background: var(--mdui-color-error);
  color: var(--mdui-color-on-error);
  border-color: var(--mdui-color-error);
}

.permission-btn.permission-cancel {
  color: var(--mdui-color-on-surface-variant);
}

/* 输入区域 */
.input-area {
  padding: 8px 12px;
  border-top: 1px solid var(--mdui-color-outline-variant);
  flex-shrink: 0;
}

.input-row {
  display: flex;
  align-items: flex-end;
  gap: 4px;
}

.message-input {
  flex: 1;
  background: var(--mdui-color-surface-container-low);
  color: var(--mdui-color-on-surface);
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  font-family: inherit;
  line-height: 1.4;
  resize: none;
  outline: none;
  min-height: 36px;
  max-height: 150px;
}

.message-input:focus {
  border-color: var(--mdui-color-primary);
}

.message-input::placeholder {
  color: var(--mdui-color-on-surface-variant);
}

.message-input:disabled {
  opacity: 0.6;
}

.send-btn {
  flex-shrink: 0;
}
</style>
