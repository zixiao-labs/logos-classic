<script setup lang="ts">
/**
 * 外部语言服务器配置对话框
 * 检测已安装的外部 LSP 服务器，允许用户启用/禁用，然后重新加载智能索引
 */

import { ref, watch } from 'vue'
import { useIntelligenceStore } from '@/stores/intelligence'
import { useNotificationStore } from '@/stores/notification'

import '@mdui/icons/check-circle.js'
import '@mdui/icons/cancel.js'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
}>()

const intelligenceStore = useIntelligenceStore()
const notificationStore = useNotificationStore()

interface DetectedServer {
  languageId: string
  serverName: string
  isInstalled: boolean
  binaryPath: string | null
  enabled: boolean
}

const servers = ref<DetectedServer[]>([])
const loading = ref(false)

watch(() => props.open, async (isOpen) => {
  if (isOpen) {
    loading.value = true
    try {
      const result = await window.electronAPI.intelligence.detectLSPServers()
      const detected = result.detectedLanguages.filter(s => s.isInstalled)

      // 获取每个语言的当前设置
      const withSettings = await Promise.all(
        detected.map(async (s) => {
          const setting = await window.electronAPI.intelligence.getExternalLspSetting(s.languageId)
          return {
            ...s,
            enabled: setting?.enabled ?? false
          }
        })
      )
      servers.value = withSettings
    } catch (error) {
      console.error('Failed to detect LSP servers:', error)
    } finally {
      loading.value = false
    }
  }
})

const toggleServer = (server: DetectedServer) => {
  server.enabled = !server.enabled
}

const handleConfirm = async () => {
  try {
    // 保存每个语言的 LSP 设置
    await Promise.all(
      servers.value.map(s =>
        window.electronAPI.intelligence.setExternalLspSetting(s.languageId, s.enabled, true)
      )
    )

    // 重新加载智能索引
    await intelligenceStore.reloadIndex()
    notificationStore.success('外部语言服务器已配置，智能索引重新加载中')
    emit('update:open', false)
  } catch (error) {
    console.error('Failed to configure external LSP:', error)
    notificationStore.error('配置外部语言服务器失败')
  }
}

const handleCancel = () => {
  emit('update:open', false)
}
</script>

<template>
  <mdui-dialog
    :open="open"
    headline="外部语言服务器配置"
    @closed="handleCancel"
  >
    <div class="lsp-dialog-content">
      <p class="lsp-description">
        检测到以下已安装的语言服务器，启用后将与智能系统协作提供增强的代码分析。
      </p>

      <div v-if="loading" class="lsp-loading">
        <mdui-linear-progress></mdui-linear-progress>
        <span>正在检测语言服务器...</span>
      </div>

      <div v-else-if="servers.length === 0" class="lsp-empty">
        未检测到已安装的外部语言服务器。
      </div>

      <div v-else class="lsp-server-list">
        <div
          v-for="server in servers"
          :key="server.languageId"
          class="lsp-server-item"
          @click="toggleServer(server)"
        >
          <div class="lsp-server-info">
            <span class="lsp-server-name">{{ server.serverName }}</span>
            <span class="lsp-server-lang">{{ server.languageId }}</span>
            <span v-if="server.binaryPath" class="lsp-server-path">{{ server.binaryPath }}</span>
          </div>
          <mdui-switch :checked="server.enabled" @click.stop @change="toggleServer(server)"></mdui-switch>
        </div>
      </div>
    </div>

    <mdui-button slot="action" variant="text" @click="handleCancel">取消</mdui-button>
    <mdui-button slot="action" variant="filled" @click="handleConfirm">确认并重新加载</mdui-button>
  </mdui-dialog>
</template>

<style scoped>
.lsp-dialog-content {
  min-width: 400px;
  padding: 8px 0;
}

.lsp-description {
  margin: 0 0 16px;
  font-size: 14px;
  color: var(--mdui-color-on-surface-variant);
}

.lsp-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 24px 0;
  color: var(--mdui-color-on-surface-variant);
}

.lsp-empty {
  padding: 24px 0;
  text-align: center;
  color: var(--mdui-color-on-surface-variant);
  font-size: 14px;
}

.lsp-server-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lsp-server-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s;
}

.lsp-server-item:hover {
  background: var(--mdui-color-surface-container-high);
}

.lsp-server-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lsp-server-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--mdui-color-on-surface);
}

.lsp-server-lang {
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
}

.lsp-server-path {
  font-size: 11px;
  color: var(--mdui-color-outline);
  font-family: monospace;
}
</style>
