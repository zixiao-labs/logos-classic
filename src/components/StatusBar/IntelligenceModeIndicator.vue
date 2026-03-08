<template>
  <div class="intelligence-mode" ref="triggerRef">
    <!-- 模式按钮 -->
    <div class="mode-trigger" @click="toggleMenu">
      <!-- 模式图标 -->
      <mdui-icon-sync v-if="intelligenceStore.isIndexing" class="spinning"></mdui-icon-sync>
      <mdui-icon-flash-on v-else-if="intelligenceStore.isSmartMode"></mdui-icon-flash-on>
      <mdui-icon-flash-off v-else></mdui-icon-flash-off>

      <!-- 模式标签 -->
      <span class="mode-label">{{ modeLabel }}</span>

      <mdui-linear-progress
        v-if="intelligenceStore.isIndexing && intelligenceStore.indexingProgress"
        :value="intelligenceStore.indexingProgress.percentage"
        :max="100"
        class="indexing-progress"
      ></mdui-linear-progress>
    </div>

    <!-- 模式信息菜单 -->
    <Teleport to="body">
      <Transition name="menu-fade">
        <div
          v-if="showMenu"
          class="mode-menu solid-floating-panel"
          :style="menuStyle"
          @click.stop
        >
          <!-- Smart Mode 选项 -->
          <div
            class="menu-item"
            :class="{ selected: intelligenceStore.isSmartMode }"
            @click="selectMode('smart')"
          >
            <div class="menu-item-header">
              <mdui-icon-flash-on></mdui-icon-flash-on>
              <span class="menu-item-title">Smart Mode</span>
              <mdui-icon-check v-if="intelligenceStore.isSmartMode" class="check-icon"></mdui-icon-check>
            </div>
            <div class="menu-item-description">
              Full indexing + external LSP collaboration
            </div>
            <div class="menu-item-features">
              <mdui-chip>Safe Rename</mdui-chip>
              <mdui-chip>Call Hierarchy</mdui-chip>
              <mdui-chip>Impact Analysis</mdui-chip>
              <mdui-chip>LSP Merge</mdui-chip>
            </div>
          </div>

          <!-- Basic Mode 选项 -->
          <div
            class="menu-item"
            :class="{ selected: intelligenceStore.isBasicMode }"
            @click="selectMode('basic')"
          >
            <div class="menu-item-header">
              <mdui-icon-flash-off></mdui-icon-flash-off>
              <span class="menu-item-title">Basic Mode</span>
              <mdui-icon-check v-if="intelligenceStore.isBasicMode" class="check-icon"></mdui-icon-check>
            </div>
            <div class="menu-item-description">
              Lightweight analysis, fast startup, low memory
            </div>
          </div>

          <mdui-divider></mdui-divider>

          <!-- 自动选择选项 -->
          <div class="menu-item auto-select" @click="toggleAutoSelect">
            <mdui-icon-auto-fix-high></mdui-icon-auto-fix-high>
            <span>Auto-select based on project</span>
            <mdui-checkbox :checked="intelligenceStore.autoSelect" @click.stop @change="toggleAutoSelect"></mdui-checkbox>
          </div>

          <!-- 活跃的外部 LSP 服务器 -->
          <div v-if="externalLspServers.length > 0" class="lsp-servers-section">
            <mdui-divider></mdui-divider>
            <div class="section-title">
              <mdui-icon-dns></mdui-icon-dns>
              External LSP Servers
            </div>
            <div class="server-list">
              <div
                v-for="server in externalLspServers"
                :key="server.languageId"
                class="server-item"
              >
                <span class="server-dot" :class="server.status"></span>
                <span class="server-lang">{{ formatLanguage(server.languageId) }}</span>
                <span class="server-status">{{ server.status }}</span>
              </div>
            </div>
          </div>

          <!-- 项目分析信息 -->
          <div v-if="intelligenceStore.projectAnalysis" class="project-analysis">
            <div class="analysis-title">Project Analysis</div>
            <div class="analysis-stats">
              <div class="stat-item">
                <span class="stat-label">Files:</span>
                <span class="stat-value">{{ intelligenceStore.projectAnalysis.fileCount.toLocaleString() }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">Est. Memory:</span>
                <span class="stat-value">{{ intelligenceStore.projectAnalysis.estimatedMemory }}MB</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">Languages:</span>
                <span class="stat-value">{{ intelligenceStore.projectAnalysis.languages.join(', ') || 'N/A' }}</span>
              </div>
            </div>
            <div v-if="intelligenceStore.autoSelect" class="analysis-recommendation">
              <mdui-icon-info class="info-icon"></mdui-icon-info>
              <span>{{ getRecommendation() }}</span>
            </div>
          </div>

          <!-- 索引状态 (Smart Mode) -->
          <div v-if="intelligenceStore.isSmartMode && intelligenceStore.indexingProgress" class="indexing-info">
            <div class="indexing-phase">
              {{ indexingPhaseLabel }}
            </div>
            <div v-if="intelligenceStore.indexingProgress.currentFile" class="indexing-file">
              {{ truncateFilePath(intelligenceStore.indexingProgress.currentFile) }}
            </div>
            <div class="indexing-stats">
              {{ intelligenceStore.indexingProgress.processedFiles }} / {{ intelligenceStore.indexingProgress.totalFiles }} files
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useIntelligenceStore } from '@/stores/intelligence'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import type { IntelligenceMode } from '@/stores/intelligence'

// 导入需要的图标
import '@mdui/icons/flash-on.js'
import '@mdui/icons/flash-off.js'
import '@mdui/icons/check.js'
import '@mdui/icons/auto-fix-high.js'
import '@mdui/icons/info.js'
import '@mdui/icons/dns.js'

const intelligenceStore = useIntelligenceStore()
const fileExplorerStore = useFileExplorerStore()

const showMenu = ref(false)
const triggerRef = ref<HTMLElement | null>(null)
const menuStyle = ref<{ bottom: string; right: string }>({ bottom: '0', right: '0' })

/** 外部 LSP 服务器状态 */
const externalLspServers = ref<Array<{ languageId: string; status: string }>>([])
let pollTimer: ReturnType<typeof setInterval> | null = null

/** 模式标签 */
const modeLabel = computed(() => {
  if (intelligenceStore.isIndexing && intelligenceStore.indexingProgress) {
    return `Indexing ${intelligenceStore.indexingProgress.percentage}%`
  }
  return intelligenceStore.isSmartMode ? 'Smart' : 'Basic'
})

/** 索引阶段标签 */
const indexingPhaseLabel = computed(() => {
  const phase = intelligenceStore.indexingProgress?.phase
  switch (phase) {
    case 'scanning': return 'Scanning files...'
    case 'parsing': return 'Parsing sources...'
    case 'indexing': return 'Building index...'
    case 'ready': return 'Index ready'
    default: return 'Idle'
  }
})

/** 格式化语言名称 */
const formatLanguage = (id: string): string => {
  const names: Record<string, string> = {
    python: 'Python',
    go: 'Go',
    rust: 'Rust',
    c: 'C',
    cpp: 'C++',
    java: 'Java',
  }
  return names[id] || id
}

/** 查询外部 LSP 状态 */
const fetchLspStatus = async () => {
  try {
    const result = await window.electronAPI?.daemon?.getExternalLspStatus?.()
    if (result?.servers) {
      externalLspServers.value = result.servers
    }
  } catch {
    // Daemon not running — ignore
  }
}

/** 切换菜单 */
const toggleMenu = () => {
  if (!showMenu.value) {
    // 计算菜单位置
    if (triggerRef.value) {
      const rect = triggerRef.value.getBoundingClientRect()
      menuStyle.value = {
        bottom: `${window.innerHeight - rect.top + 4}px`,
        right: `${window.innerWidth - rect.right}px`
      }
    }
    // 打开时刷新状态
    fetchLspStatus()
  }
  showMenu.value = !showMenu.value
}

/** 选择模式 */
const selectMode = async (mode: IntelligenceMode) => {
  if (intelligenceStore.mode === mode) return
  await intelligenceStore.setMode(mode)
  if (fileExplorerStore.rootPath) {
    await intelligenceStore.persistToProject(fileExplorerStore.rootPath)
  }
}

/** 切换自动选择 */
const toggleAutoSelect = async () => {
  await intelligenceStore.setAutoSelect(!intelligenceStore.autoSelect)
  if (fileExplorerStore.rootPath) {
    await intelligenceStore.persistToProject(fileExplorerStore.rootPath)
  }
}

/** 截断文件路径 */
const truncateFilePath = (filePath: string) => {
  const maxLength = 40
  if (filePath.length <= maxLength) return filePath
  const parts = filePath.split('/')
  if (parts.length > 2) {
    return `.../${parts.slice(-2).join('/')}`
  }
  return `...${filePath.slice(-maxLength)}`
}

/** 获取自动模式推荐说明 */
const getRecommendation = () => {
  const analysis = intelligenceStore.projectAnalysis
  if (!analysis) return ''

  if (analysis.fileCount > intelligenceStore.smartModeThreshold.maxFiles) {
    return `Large project (${analysis.fileCount} files) - Smart Mode stays on`
  }
  if (analysis.estimatedMemory > intelligenceStore.smartModeThreshold.maxMemoryMB) {
    return `High memory usage (${analysis.estimatedMemory}MB) - Smart Mode stays on`
  }
  if (analysis.hasComplexDependencies) {
    return 'Complex dependencies detected - Smart Mode recommended'
  }
  return 'Smart Mode is active'
}

/** 点击外部关闭菜单 */
const handleClickOutside = (event: MouseEvent) => {
  if (showMenu.value && triggerRef.value && !triggerRef.value.contains(event.target as Node)) {
    showMenu.value = false
  }
}

/** 菜单打开时定期刷新 LSP 状态 */
watch(showMenu, (open) => {
  if (open) {
    pollTimer = setInterval(fetchLspStatus, 5000)
  } else if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
})

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
})

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutside)
  if (pollTimer) clearInterval(pollTimer)
})
</script>

<style scoped>
.intelligence-mode {
  position: relative;
  height: 100%;
}

.mode-trigger {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  height: 100%;
  cursor: pointer;
  border-radius: 2px;
  transition: background-color 0.15s;
}

.mode-trigger:hover {
  background: rgba(255, 255, 255, 0.1);
}

.mode-trigger mdui-icon-flash-on,
.mode-trigger mdui-icon-flash-off,
.mode-trigger mdui-icon-sync {
  font-size: 14px;
}

.mode-label {
  font-size: 12px;
  font-weight: 500;
}

.indexing-progress {
  width: 40px;
  margin-left: 4px;
}

.spinning {
  animation: spin 2s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* 菜单样式：实心悬浮面板，不透明 */
.mode-menu {
  position: fixed;
  min-width: 300px;
  background: rgb(var(--mdui-color-surface-container-high, 45 45 45));
  background-color: rgb(var(--mdui-color-surface-container-high, 45 45 45));
  border: 1px solid rgb(var(--mdui-color-outline-variant));
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  padding: 8px;
  z-index: 9999;
  opacity: 1;
  backdrop-filter: none;
}

.menu-item {
  padding: 12px;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 0.15s;
}

.menu-item:hover {
  background: rgb(var(--mdui-color-surface-container-highest));
}

.menu-item.selected {
  background: rgb(var(--mdui-color-secondary-container));
}

.menu-item-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.menu-item-header mdui-icon-flash-on,
.menu-item-header mdui-icon-flash-off {
  font-size: 18px;
  color: rgb(var(--mdui-color-primary));
}

.menu-item-title {
  font-size: 14px;
  font-weight: 500;
  color: rgb(var(--mdui-color-on-surface));
  flex: 1;
}

.check-icon {
  font-size: 16px;
  color: rgb(var(--mdui-color-primary));
}

.menu-item-description {
  font-size: 12px;
  color: rgb(var(--mdui-color-on-surface-variant));
  margin-bottom: 8px;
  padding-left: 26px;
}

.menu-item-features {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-left: 26px;
}

.menu-item-features mdui-chip {
  --mdui-comp-chip-container-height: 20px;
  font-size: 10px;
}

.mode-menu mdui-divider {
  margin: 8px 0;
}

.menu-item.auto-select {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
}

.menu-item.auto-select mdui-icon-auto-fix-high {
  font-size: 18px;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.menu-item.auto-select span {
  flex: 1;
  font-size: 13px;
  color: rgb(var(--mdui-color-on-surface));
}

.menu-item.auto-select mdui-checkbox {
  --mdui-comp-checkbox-size: 18px;
}

/* 外部 LSP 服务器列表 */
.lsp-servers-section {
  margin-top: 4px;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px 4px;
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.section-title mdui-icon-dns {
  font-size: 14px;
}

.server-list {
  padding: 4px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.server-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 12px;
}

.server-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.server-dot.running {
  background-color: rgb(var(--mdui-color-primary));
  box-shadow: 0 0 4px rgb(var(--mdui-color-primary));
}

.server-dot.unavailable {
  background-color: rgb(var(--mdui-color-on-surface-variant));
  opacity: 0.4;
}

.server-lang {
  flex: 1;
  color: rgb(var(--mdui-color-on-surface));
  font-weight: 500;
}

.server-status {
  color: rgb(var(--mdui-color-on-surface-variant));
  font-size: 11px;
  text-transform: capitalize;
}

.indexing-info {
  padding: 12px;
  background: rgb(var(--mdui-color-surface-container));
  border-radius: 6px;
  margin-top: 8px;
}

.indexing-phase {
  font-size: 12px;
  font-weight: 500;
  color: rgb(var(--mdui-color-primary));
  margin-bottom: 4px;
}

.indexing-file {
  font-size: 11px;
  color: rgb(var(--mdui-color-on-surface-variant));
  margin-bottom: 4px;
  font-family: monospace;
}

.indexing-stats {
  font-size: 11px;
  color: rgb(var(--mdui-color-on-surface-variant));
}

/* 项目分析信息样式 */
.project-analysis {
  padding: 12px;
  background: rgb(var(--mdui-color-surface-container));
  border-radius: 6px;
  margin-top: 8px;
}

.analysis-title {
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--mdui-color-on-surface));
  margin-bottom: 8px;
}

.analysis-stats {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}

.stat-item {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
}

.stat-label {
  color: rgb(var(--mdui-color-on-surface-variant));
  font-weight: 500;
}

.stat-value {
  color: rgb(var(--mdui-color-on-surface));
  font-family: monospace;
}

.analysis-recommendation {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px;
  background: rgb(var(--mdui-color-primary-container));
  border-radius: 4px;
  font-size: 11px;
  color: rgb(var(--mdui-color-on-primary-container));
  line-height: 1.4;
}

.info-icon {
  font-size: 14px;
  flex-shrink: 0;
}

/* 菜单动画 */
.menu-fade-enter-active,
.menu-fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.menu-fade-enter-from,
.menu-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
</style>
