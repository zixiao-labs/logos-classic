import { ref, computed, onMounted, onUnmounted } from 'vue'
import type { Ref } from 'vue'
import type { IndexingProgress, LanguageServerStatus } from '@/types/intelligence'
import { getIntelligenceManager } from '@/services/lsp/IntelligenceManager'
import type { useIntelligenceStore } from '@/stores/intelligence'

export interface AppLifecycleContext {
  intelligenceStore: ReturnType<typeof useIntelligenceStore>
}

export function useAppLifecycle(context: AppLifecycleContext) {
  const { intelligenceStore } = context

  // 索引进度状态
  const indexingProgress = ref<IndexingProgress | null>(null)
  let unsubscribeProgress: (() => void) | null = null
  let unsubscribeServerStatus: (() => void) | null = null
  let indexingCompleteTimer: ReturnType<typeof setTimeout> | null = null
  const indexingJustCompleted = ref(false)

  // LSP 服务器状态
  const lspServers = ref<LanguageServerStatus[]>([])

  /** 是否应显示索引进度（索引中 + 完成后保留 3 秒） */
  const showIndexingStatus = computed(() => {
    if (!indexingProgress.value) return false
    const phase = indexingProgress.value.phase
    if (phase === 'scanning' || phase === 'parsing' || phase === 'indexing') return true
    if (phase === 'ready' && indexingJustCompleted.value) return true
    return false
  })

  const initIntelligenceSubscriptions = () => {
    if (!window.electronAPI) return

    // 订阅索引进度
    unsubscribeProgress = window.electronAPI.intelligence.onIndexingProgress((progress) => {
      indexingProgress.value = progress
      // 同步到 intelligence store
      intelligenceStore.setIndexingProgress(progress)

      // 索引完成后保留显示 3 秒
      if (progress.phase === 'ready') {
        indexingJustCompleted.value = true
        if (indexingCompleteTimer) clearTimeout(indexingCompleteTimer)
        indexingCompleteTimer = setTimeout(() => {
          indexingJustCompleted.value = false
        }, 3000)

        // 索引完成后刷新所有打开文件的诊断，消除索引前的误报
        getIntelligenceManager().refreshAllOpenDiagnostics().catch(error => {
          console.warn('[App] Failed to refresh diagnostics after indexing:', error)
        })
      } else if (progress.phase !== 'idle') {
        // 索引重新开始时取消延迟隐藏
        indexingJustCompleted.value = false
        if (indexingCompleteTimer) {
          clearTimeout(indexingCompleteTimer)
          indexingCompleteTimer = null
        }
      }
    })

    // 订阅 LSP 服务器状态变化
    unsubscribeServerStatus = window.electronAPI.intelligence.onServerStatusChange((status) => {
      const idx = lspServers.value.findIndex(s => s.language === status.language)
      if (idx >= 0) {
        lspServers.value[idx] = status
      } else {
        lspServers.value.push(status)
      }
      intelligenceStore.updateServerStatus(status)
    })
  }

  const fetchInitialServiceStatus = async () => {
    if (!window.electronAPI) return
    try {
      const serviceStatus = await window.electronAPI.intelligence.getServiceStatus()
      lspServers.value = serviceStatus.servers
      // 同步到 intelligence store
      serviceStatus.servers.forEach((s: LanguageServerStatus) => intelligenceStore.updateServerStatus(s))
    } catch {
      // 忽略初始化错误
    }
  }

  onMounted(() => {
    initIntelligenceSubscriptions()
    fetchInitialServiceStatus()
  })

  onUnmounted(() => {
    if (unsubscribeProgress) {
      unsubscribeProgress()
    }
    if (unsubscribeServerStatus) {
      unsubscribeServerStatus()
    }
    if (indexingCompleteTimer) {
      clearTimeout(indexingCompleteTimer)
    }
  })

  return {
    indexingProgress,
    indexingJustCompleted,
    showIndexingStatus,
    lspServers,
  }
}
