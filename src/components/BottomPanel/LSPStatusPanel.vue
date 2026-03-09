<script setup lang="ts">
/**
 * LSP Status Panel
 * 展示所有运行中的语言服务器状态（daemon + 第三方 LSP）
 * 显示能力路由详情和服务器控制
 */

import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useIntelligenceStore, type HybridServerInfo } from '@/stores/intelligence'
import { CapabilityRouter, type Capability } from '@/services/lsp/CapabilityRouter'

import '@mdui/icons/dns.js'
import '@mdui/icons/refresh.js'
import '@mdui/icons/memory.js'
import '@mdui/icons/check-circle.js'
import '@mdui/icons/cancel.js'
import '@mdui/icons/sync.js'
import '@mdui/icons/info.js'

const intelligenceStore = useIntelligenceStore()

const filterText = ref('')
const expandedServers = ref<Set<string>>(new Set())
const capabilityRouter = new CapabilityRouter()
let pollTimer: ReturnType<typeof setInterval> | null = null

/** 从 store 同步 hybrid languages 到 router */
const syncRouter = () => {
  for (const server of intelligenceStore.hybridServers) {
    if (server.status === 'running') {
      capabilityRouter.addHybridLanguage(server.languageId)
    } else {
      capabilityRouter.removeHybridLanguage(server.languageId)
    }
  }
}

/** daemon 服务器条目 */
interface DaemonServerEntry {
  type: 'daemon'
  name: string
  languageId: string
  status: 'running' | 'stopped' | 'error'
  capabilities: Capability[]
}

/** 第三方 LSP 服务器条目 */
interface HybridServerEntry {
  type: 'hybrid'
  name: string
  languageId: string
  status: HybridServerInfo['status']
  capabilities: string[]
  errorMessage?: string
}

type ServerEntry = DaemonServerEntry | HybridServerEntry

/** 合并所有服务器 */
const allServers = computed<ServerEntry[]>(() => {
  syncRouter()
  const servers: ServerEntry[] = []

  // Daemon（始终运行）
  if (intelligenceStore.isSmartMode) {
    const daemonLangs = new Set<string>()
    // 收集 daemon 覆盖的语言
    for (const server of intelligenceStore.hybridServers) {
      daemonLangs.add(server.languageId)
    }
    servers.push({
      type: 'daemon',
      name: 'Logos Daemon',
      languageId: '*',
      status: intelligenceStore.isReady ? 'running' : intelligenceStore.isIndexing ? 'running' : 'stopped',
      capabilities: capabilityRouter.getDaemonCapabilities('*'),
    })
  }

  // 第三方 LSP 服务器
  for (const server of intelligenceStore.hybridServers) {
    servers.push({
      type: 'hybrid',
      name: server.serverName,
      languageId: server.languageId,
      status: server.status,
      capabilities: server.capabilities,
      errorMessage: server.errorMessage,
    })
  }

  return servers
})

/** 过滤后的服务器列表 */
const filteredServers = computed(() => {
  const text = filterText.value.trim().toLowerCase()
  if (!text) return allServers.value
  return allServers.value.filter(s =>
    s.name.toLowerCase().includes(text) ||
    s.languageId.toLowerCase().includes(text)
  )
})

/** 格式化语言名称 */
const formatLanguage = (id: string): string => {
  const names: Record<string, string> = {
    '*': 'All Languages',
    python: 'Python',
    go: 'Go',
    rust: 'Rust',
    c: 'C/C++',
    cpp: 'C++',
    java: 'Java',
  }
  return names[id] || id
}

/** 格式化能力名称 */
const formatCapability = (cap: string): string => {
  const names: Record<string, string> = {
    completions: 'Completions',
    diagnostics: 'Diagnostics',
    hover: 'Hover',
    definition: 'Go to Definition',
    references: 'Find References',
    rename: 'Rename',
    signatureHelp: 'Signature Help',
    codeActions: 'Code Actions',
    refactoring: 'Refactoring',
    callHierarchy: 'Call Hierarchy',
    impactAnalysis: 'Impact Analysis',
  }
  return names[cap] || cap
}

/** 状态标签 */
const statusLabel = (status: string): string => {
  switch (status) {
    case 'running': return 'Running'
    case 'starting': return 'Starting'
    case 'detected': return 'Detected'
    case 'stopped': return 'Stopped'
    case 'error': return 'Error'
    default: return status
  }
}

/** 切换服务器展开 */
const toggleServer = (key: string) => {
  if (expandedServers.value.has(key)) {
    expandedServers.value.delete(key)
  } else {
    expandedServers.value.add(key)
  }
}

const isExpanded = (key: string) => expandedServers.value.has(key)

/** 刷新混合模式状态 */
const refreshStatus = async () => {
  // 第一步：检测已安装的 LSP 二进制 → 标记为 detected
  try {
    const result = await window.electronAPI?.intelligence?.detectLSPServers?.()
    if (result?.detectedLanguages) {
      const servers = result.detectedLanguages
        .filter((lang: { isInstalled: boolean }) => lang.isInstalled)
        .map((lang: { languageId: string; serverName: string }) => ({
          languageId: lang.languageId,
          serverName: lang.serverName,
          status: 'detected' as const,
          capabilities: ['completions', 'diagnostics', 'hover', 'definition', 'references', 'rename'],
        }))
      intelligenceStore.setHybridServers(servers)
    }
  } catch {
    // Ignore errors
  }

  // 第二步：查询 daemon 获取真实进程状态
  try {
    const result = await window.electronAPI?.daemon?.getExternalLspStatus?.()
    if (result?.servers) {
      for (const server of result.servers) {
        intelligenceStore.updateHybridServerStatus(
          server.languageId,
          server.status === 'running' ? 'running' : 'detected'
        )
      }
    }
  } catch {
    // Daemon not running
  }
}

onMounted(() => {
  refreshStatus()
  pollTimer = setInterval(refreshStatus, 10000)
})

onUnmounted(() => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
})
</script>

<template>
  <div class="lsp-status-panel">
    <div class="panel-toolbar">
      <div class="toolbar-left">
        <input
          v-model="filterText"
          class="filter-input"
          type="text"
          placeholder="Filter servers..."
        />
        <div class="server-counts">
          <span class="count-badge running">
            {{ allServers.filter(s => s.status === 'running').length }} running
          </span>
          <span v-if="allServers.some(s => s.status === 'error')" class="count-badge error">
            {{ allServers.filter(s => s.status === 'error').length }} error
          </span>
        </div>
      </div>
      <div class="toolbar-right">
        <mdui-button-icon @click="refreshStatus" title="Refresh">
          <mdui-icon-refresh></mdui-icon-refresh>
        </mdui-button-icon>
      </div>
    </div>

    <div class="panel-body">
      <div v-if="filteredServers.length === 0" class="empty-state">
        <mdui-icon-dns class="empty-icon"></mdui-icon-dns>
        <p v-if="allServers.length === 0">No language servers active</p>
        <p v-else>No matching servers</p>
      </div>

      <div v-else class="server-list">
        <div
          v-for="server in filteredServers"
          :key="`${server.type}-${server.languageId}`"
          class="server-card"
          :class="{ expanded: isExpanded(`${server.type}-${server.languageId}`) }"
        >
          <!-- 服务器头部 -->
          <div
            class="server-header"
            @click="toggleServer(`${server.type}-${server.languageId}`)"
          >
            <div class="server-icon">
              <mdui-icon-memory v-if="server.type === 'daemon'"></mdui-icon-memory>
              <mdui-icon-dns v-else></mdui-icon-dns>
            </div>
            <div class="server-info">
              <span class="server-name">{{ server.name }}</span>
              <span class="server-lang">{{ formatLanguage(server.languageId) }}</span>
            </div>
            <div class="server-status-area">
              <span class="status-dot" :class="server.status"></span>
              <span class="status-text" :class="server.status">{{ statusLabel(server.status) }}</span>
            </div>
            <mdui-chip v-if="server.type === 'daemon'" class="type-badge">daemon</mdui-chip>
            <mdui-chip v-else class="type-badge hybrid">LSP</mdui-chip>
          </div>

          <!-- 展开的详情 -->
          <div
            v-if="isExpanded(`${server.type}-${server.languageId}`)"
            class="server-details"
          >
            <!-- 错误信息 -->
            <div v-if="server.type === 'hybrid' && server.errorMessage" class="error-info">
              <mdui-icon-cancel></mdui-icon-cancel>
              <span>{{ server.errorMessage }}</span>
            </div>

            <!-- 能力列表 -->
            <div class="capabilities-section">
              <div class="section-label">Capabilities</div>
              <div class="capabilities-list">
                <mdui-chip
                  v-for="cap in server.capabilities"
                  :key="cap"
                  class="capability-chip"
                >
                  {{ formatCapability(cap) }}
                </mdui-chip>
                <span v-if="server.capabilities.length === 0" class="no-caps">
                  No capabilities registered
                </span>
              </div>
            </div>

            <!-- 路由信息（仅第三方 LSP） -->
            <div v-if="server.type === 'hybrid'" class="routing-section">
              <div class="section-label">Routing</div>
              <div class="routing-info">
                <mdui-icon-info class="routing-icon"></mdui-icon-info>
                <span>
                  Primary provider for {{ formatLanguage(server.languageId) }}.
                  Daemon provides fallback for all capabilities.
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lsp-status-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--mdui-color-surface);
}

.panel-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--mdui-color-outline-variant);
  background: var(--mdui-color-surface-container);
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.filter-input {
  width: 200px;
  padding: 6px 8px;
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 6px;
  background: var(--mdui-color-surface);
  color: var(--mdui-color-on-surface);
  font-size: 12px;
}

.filter-input:focus {
  outline: none;
  border-color: var(--mdui-color-primary);
}

.server-counts {
  display: flex;
  gap: 6px;
}

.count-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
}

.count-badge.running {
  background: var(--mdui-color-primary-container);
  color: var(--mdui-color-on-primary-container);
}

.count-badge.error {
  background: var(--mdui-color-error);
  color: var(--mdui-color-on-error);
}

.toolbar-right {
  display: flex;
  gap: 4px;
}

.toolbar-right mdui-button-icon {
  --mdui-comp-button-icon-size: 28px;
}

.panel-body {
  flex: 1;
  overflow: auto;
  padding: 8px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  color: var(--mdui-color-on-surface-variant);
}

.empty-icon {
  font-size: 32px;
  opacity: 0.5;
}

.server-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.server-card {
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
  overflow: hidden;
}

.server-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  cursor: pointer;
  background: var(--mdui-color-surface-container-high);
  transition: background 0.15s;
}

.server-header:hover {
  background: var(--mdui-color-surface-container-highest);
}

.server-icon {
  display: flex;
  align-items: center;
  color: var(--mdui-color-primary);
  font-size: 20px;
}

.server-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.server-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--mdui-color-on-surface);
}

.server-lang {
  font-size: 11px;
  color: var(--mdui-color-on-surface-variant);
}

.server-status-area {
  display: flex;
  align-items: center;
  gap: 6px;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.status-dot.running {
  background: var(--mdui-color-primary);
  box-shadow: 0 0 4px var(--mdui-color-primary);
}

.status-dot.starting {
  background: var(--mdui-color-tertiary, #ffc107);
  animation: pulse 1.5s ease-in-out infinite;
}

.status-dot.detected {
  background: var(--mdui-color-on-surface-variant);
  opacity: 0.5;
}

.status-dot.stopped {
  background: var(--mdui-color-on-surface-variant);
  opacity: 0.3;
}

.status-dot.error {
  background: var(--mdui-color-error);
  box-shadow: 0 0 4px var(--mdui-color-error);
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}

.status-text {
  font-size: 11px;
  text-transform: capitalize;
}

.status-text.running {
  color: var(--mdui-color-primary);
}

.status-text.error {
  color: var(--mdui-color-error);
}

.status-text.starting {
  color: var(--mdui-color-tertiary, #ffc107);
}

.status-text.stopped,
.status-text.detected {
  color: var(--mdui-color-on-surface-variant);
}

.type-badge {
  --mdui-comp-chip-container-height: 22px;
  font-size: 10px;
}

.type-badge.hybrid {
  --mdui-comp-chip-elevated-container-color: var(--mdui-color-tertiary-container);
}

.server-details {
  padding: 12px;
  background: var(--mdui-color-surface);
  border-top: 1px solid var(--mdui-color-outline-variant);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.error-info {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border-radius: 6px;
  background: var(--mdui-color-error-container);
  color: var(--mdui-color-on-error-container);
  font-size: 12px;
}

.error-info mdui-icon-cancel {
  font-size: 16px;
  flex-shrink: 0;
}

.section-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--mdui-color-on-surface-variant);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 6px;
}

.capabilities-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.capability-chip {
  --mdui-comp-chip-container-height: 24px;
  font-size: 11px;
}

.no-caps {
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
  font-style: italic;
}

.routing-section {
  margin-top: 4px;
}

.routing-info {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px;
  background: var(--mdui-color-surface-container);
  border-radius: 6px;
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
  line-height: 1.4;
}

.routing-icon {
  font-size: 14px;
  flex-shrink: 0;
  margin-top: 1px;
}
</style>
