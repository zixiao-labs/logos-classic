import { onMounted, onUnmounted } from 'vue'
import type { Ref } from 'vue'
import type { useIntelligenceStore } from '@/stores/intelligence'
import type { useBottomPanelStore } from '@/stores/bottomPanel'
import type FeedbackReportDialog from '@/components/FeedbackReportDialog.vue'

export interface AppShortcutsContext {
  intelligenceStore: ReturnType<typeof useIntelligenceStore>
  bottomPanelStore: ReturnType<typeof useBottomPanelStore>
  feedbackDialogRef: Ref<InstanceType<typeof FeedbackReportDialog> | null>
  activeSidebarPanel: Ref<string>
  sidebarOpen: Ref<boolean>
  openCommandPalette: () => void
  openQuickOpen: () => void
  toggleTerminalPanel: () => void
}

export function useAppShortcuts(context: AppShortcutsContext) {
  const {
    intelligenceStore,
    bottomPanelStore,
    feedbackDialogRef,
    activeSidebarPanel,
    sidebarOpen,
    openCommandPalette,
    openQuickOpen,
    toggleTerminalPanel,
  } = context

  // 处理反馈快捷键 (Ctrl + Alt + Shift + F)
  const handleFeedbackShortcut = (event: KeyboardEvent) => {
    if (event.ctrlKey && event.altKey && event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      feedbackDialogRef.value?.open()
    }
  }

  // 处理智能模式快捷键
  // Ctrl + Alt + I/M: Smart Mode
  const handleIntelligenceModeShortcut = async (event: KeyboardEvent) => {
    if (!event.ctrlKey || !event.altKey || event.shiftKey) return

    const key = event.key.toLowerCase()

    if (key === 'i' || key === 'm') {
      event.preventDefault()
      await intelligenceStore.setMode('smart')
    }
  }

  // VS Code 风格的全局快捷键
  // Cmd/Ctrl + B: 切换侧边栏
  // Cmd/Ctrl + J: 切换底部面板
  // Ctrl + `: 切换终端
  // Cmd/Ctrl + Shift + E/F/G/D/X: 资源管理器/搜索/源码管理/调试/扩展
  // Cmd/Ctrl + Shift + M/U: 问题/输出 面板
  const handleWorkbenchShortcuts = (event: KeyboardEvent) => {
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
    const primaryKey = isMac ? event.metaKey : event.ctrlKey
    const key = event.key.toLowerCase()
    const isBackquote = event.code === 'Backquote' || event.key === '`'

    if (event.ctrlKey && isBackquote) {
      event.preventDefault()
      toggleTerminalPanel()
      return
    }

    if (!primaryKey) return

    if (!event.shiftKey) {
      if (key === 'b') {
        event.preventDefault()
        sidebarOpen.value = !sidebarOpen.value
        return
      }
      if (key === 'j') {
        event.preventDefault()
        bottomPanelStore.togglePanel()
        return
      }
      if (key === 'p') {
        event.preventDefault()
        openQuickOpen()
        return
      }
      return
    }

    switch (key) {
      case 'p':
        event.preventDefault()
        openCommandPalette()
        break
      case 'e':
        event.preventDefault()
        activeSidebarPanel.value = 'explorer'
        sidebarOpen.value = true
        break
      case 'f':
        event.preventDefault()
        activeSidebarPanel.value = 'search'
        sidebarOpen.value = true
        break
      case 'g':
        event.preventDefault()
        activeSidebarPanel.value = 'git'
        sidebarOpen.value = true
        break
      case 'd':
        event.preventDefault()
        activeSidebarPanel.value = 'debug'
        sidebarOpen.value = true
        break
      case 'x':
        event.preventDefault()
        activeSidebarPanel.value = 'extensions'
        sidebarOpen.value = true
        break
      case 'm':
        event.preventDefault()
        bottomPanelStore.setActiveTab('problems')
        break
      case 'u':
        event.preventDefault()
        bottomPanelStore.setActiveTab('output')
        break
      default:
        break
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', handleFeedbackShortcut)
    window.addEventListener('keydown', handleIntelligenceModeShortcut)
    window.addEventListener('keydown', handleWorkbenchShortcuts)
  })

  onUnmounted(() => {
    window.removeEventListener('keydown', handleFeedbackShortcut)
    window.removeEventListener('keydown', handleIntelligenceModeShortcut)
    window.removeEventListener('keydown', handleWorkbenchShortcuts)
  })
}
