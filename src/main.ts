import { createApp } from 'vue'
import { createPinia } from 'pinia'
import * as Sentry from '@sentry/electron/renderer'
import App from './App.vue'
import router from './router'
import { i18n } from '@/i18n'

// MDUI 样式和组件
import 'mdui/mdui.css'
import 'mdui'

// MDUI 图标 - 按需导入
import '@mdui/icons/home.js'
import '@mdui/icons/search.js'
import '@mdui/icons/settings.js'
import '@mdui/icons/folder.js'
import '@mdui/icons/folder-open.js'
import '@mdui/icons/terminal.js'
import '@mdui/icons/code.js'
import '@mdui/icons/play-arrow.js'
import '@mdui/icons/stop.js'
import '@mdui/icons/refresh.js'
import '@mdui/icons/dashboard.js'
import '@mdui/icons/notifications.js'
import '@mdui/icons/account-circle.js'
import '@mdui/icons/menu.js'
import '@mdui/icons/close.js'
import '@mdui/icons/add.js'
import '@mdui/icons/remove.js'
import '@mdui/icons/edit.js'
import '@mdui/icons/delete.js'
import '@mdui/icons/save.js'
import '@mdui/icons/undo.js'
import '@mdui/icons/redo.js'
import '@mdui/icons/content-copy.js'
import '@mdui/icons/content-paste.js'
import '@mdui/icons/content-cut.js'
import '@mdui/icons/check.js'
import '@mdui/icons/error.js'
import '@mdui/icons/warning.js'
import '@mdui/icons/info.js'
import '@mdui/icons/cloud.js'
import '@mdui/icons/cloud-upload.js'
import '@mdui/icons/cloud-download.js'
import '@mdui/icons/sync.js'
import '@mdui/icons/build.js'
import '@mdui/icons/bug-report.js'
import '@mdui/icons/source.js'
import '@mdui/icons/commit.js'
import '@mdui/icons/merge.js'
import '@mdui/icons/call-split.js'

// 更多图标 - 文件资源管理器
import '@mdui/icons/note-add.js'
import '@mdui/icons/create-new-folder.js'
import '@mdui/icons/unfold-less.js'
import '@mdui/icons/chevron-right.js'
import '@mdui/icons/insert-drive-file.js'
import '@mdui/icons/description.js'
import '@mdui/icons/image.js'
import '@mdui/icons/data-object.js'
import '@mdui/icons/javascript.js'
import '@mdui/icons/html.js'
import '@mdui/icons/palette.js'
import '@mdui/icons/inventory.js'
import '@mdui/icons/lock.js'
import '@mdui/icons/vpn-key.js'
import '@mdui/icons/gavel.js'
import '@mdui/icons/menu-book.js'
import '@mdui/icons/sailing.js'
import '@mdui/icons/memory.js'
import '@mdui/icons/font-download.js'
import '@mdui/icons/storage.js'
import '@mdui/icons/article.js'
import '@mdui/icons/api.js'
import '@mdui/icons/widgets.js'
import '@mdui/icons/view-module.js'
import '@mdui/icons/handyman.js'
import '@mdui/icons/library-books.js'
import '@mdui/icons/science.js'
import '@mdui/icons/folder-special.js'
import '@mdui/icons/folder-zip.js'
import '@mdui/icons/folder-shared.js'
import '@mdui/icons/perm-media.js'
import '@mdui/icons/computer.js'
import '@mdui/icons/help-outline.js'
import '@mdui/icons/drive-file-rename-outline.js'

// 主题切换图标
import '@mdui/icons/dark-mode.js'
import '@mdui/icons/light-mode.js'

// 全局样式
import './styles/main.css'

import { useThemeStore } from '@/stores/theme'
import { useSettingsStore } from '@/stores/settings'
import { useNotificationStore } from '@/stores/notification'
import { useEditorStore } from '@/stores/editor'
import { useDiffStore } from '@/stores/diff'
import type { ExtensionHostMessage } from '@/types'
import { detectLanguage } from '@/utils'
import * as monaco from 'monaco-editor'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)
app.use(i18n)

// 初始化主题
const themeStore = useThemeStore(pinia)
themeStore.initTheme()

// 初始化设置
const settingsStore = useSettingsStore(pinia)
settingsStore.init()

// 根据设置更新 i18n locale
{
  const lang = settingsStore.language
  if (lang && lang !== 'system') {
    i18n.global.locale.value = lang as 'zh-CN' | 'en-US'
  } else {
    // 跟随系统
    const systemLang = navigator.language || 'zh-CN'
    if (systemLang.startsWith('en')) {
      i18n.global.locale.value = 'en-US'
    } else {
      i18n.global.locale.value = 'zh-CN'
    }
  }
}

const notificationStore = useNotificationStore(pinia)
const editorStore = useEditorStore(pinia)
const diffStore = useDiffStore(pinia)

const stripUriQuery = (value: string) => value.split('?')[0].split('#')[0]

const getFilenameFromUri = (value: string) => {
  const cleaned = stripUriQuery(value)
  return cleaned.split(/[\\/]/).pop() || cleaned
}

const decodeFileUri = (value: string) => {
  if (!value.startsWith('file://')) {
    return value
  }
  return decodeURIComponent(value.replace(/^file:\/\//, ''))
}

const loadContentForUri = async (value: string) => {
  const cleaned = value.trim()
  if (!cleaned) return ''
  if (!cleaned.includes('://') || cleaned.startsWith('file://')) {
    const path = decodeFileUri(cleaned)
    if (!path) return ''
    try {
      return await window.electronAPI.fileSystem.readFile(path)
    } catch {
      return ''
    }
  }
  if (window.electronAPI?.extensions?.provideTextDocumentContent) {
    const content = await window.electronAPI.extensions.provideTextDocumentContent({ uri: cleaned })
    return content ?? ''
  }
  return ''
}

// Expose a handler for extension-driven commands (used by the extension host bridge)
(window as any).__logosHandleExtensionCommand = async (payload: { command?: string; args?: unknown[] }) => {
  const command = payload.command
  const args = payload.args ?? []

  if (!command) {
    return undefined
  }

  if (command === 'workbench.view.scm') {
    window.dispatchEvent(new CustomEvent('extensions:open-scm'))
    return true
  }

  if (command === 'workbench.action.openSettings') {
    window.dispatchEvent(new CustomEvent('extensions:open-settings'))
    return true
  }

  if (command === 'workbench.action.showCommands') {
    window.dispatchEvent(new CustomEvent('extensions:show-commands'))
    return true
  }

  if (command === 'workbench.action.quickOpen') {
    window.dispatchEvent(new CustomEvent('extensions:quick-open'))
    return true
  }

  if (command === 'vscode.open') {
    const target = typeof args[0] === 'string' ? args[0] : ''
    if (!target) return false
    if (!target.includes('://') || target.startsWith('file://')) {
      const path = decodeFileUri(target)
      await editorStore.openFile(path)
      router.push('/')
      return true
    }
    const content = await loadContentForUri(target)
    const title = getFilenameFromUri(target)
    const language = detectLanguage(title)
    await editorStore.openVirtualFile({ uri: target, content, language, title, readOnly: true })
    router.push('/')
    return true
  }

  if (command === 'vscode.diff') {
    const left = typeof args[0] === 'string' ? args[0] : ''
    const right = typeof args[1] === 'string' ? args[1] : ''
    const title = typeof args[2] === 'string' ? args[2] : 'Diff'
    const leftContent = await loadContentForUri(left)
    const rightContent = await loadContentForUri(right)
    const language = detectLanguage(getFilenameFromUri(right || left || title))
    diffStore.openDiffWithContents(title, leftContent, rightContent, language)
    router.push('/diff')
    return true
  }

  return undefined
}

type WorkspaceEditEntry = {
  uri: string
  edits: Array<{
    range: { start: { line: number; character: number }; end: { line: number; character: number } }
    newText: string
  }>
}

function applyTextEdits(content: string, edits: WorkspaceEditEntry['edits']): string {
  const lines = content.split('\n')
  const getOffset = (line: number, character: number): number => {
    let offset = 0
    for (let i = 0; i < Math.min(line, lines.length); i++) {
      offset += lines[i].length + 1
    }
    return offset + Math.min(character, (lines[line] ?? '').length)
  }
  const sorted = [...edits].sort((a, b) =>
    b.range.start.line !== a.range.start.line
      ? b.range.start.line - a.range.start.line
      : b.range.start.character - a.range.start.character
  )
  let result = content
  for (const edit of sorted) {
    const start = getOffset(edit.range.start.line, edit.range.start.character)
    const end = getOffset(edit.range.end.line, edit.range.end.character)
    result = result.slice(0, start) + edit.newText + result.slice(end)
  }
  return result
}

// Expose a handler for extension-driven workspace edits (used by workspace.applyEdit)
;(window as any).__logosApplyWorkspaceEdit = async (edit: { edits: WorkspaceEditEntry[] }): Promise<boolean> => {
  if (!edit?.edits?.length) {
    return false
  }
  let applied = false
  for (const entry of edit.edits) {
    if (!entry.edits?.length) {
      continue
    }
    const uri = entry.uri.startsWith('file://') ? monaco.Uri.parse(entry.uri) : monaco.Uri.file(entry.uri)
    const model = monaco.editor.getModel(uri)
    if (model) {
      const monacoEdits = entry.edits.map(e => ({
        range: new monaco.Range(
          e.range.start.line + 1,
          e.range.start.character + 1,
          e.range.end.line + 1,
          e.range.end.character + 1
        ),
        text: e.newText
      }))
      if (monacoEdits.length > 0) {
        model.pushEditOperations([], monacoEdits, () => null)
        applied = true
      }
    } else {
      // File not open in Monaco — apply edits directly to disk
      try {
        const filePath = uri.fsPath
        const current = await window.electronAPI.fileSystem.readFile(filePath)
        const updated = applyTextEdits(current, entry.edits)
        await window.electronAPI.fileSystem.writeFile(filePath, updated)
        applied = true
      } catch {
        // Skip this entry if the file cannot be read or written
      }
    }
  }
  return applied
}

if (window.electronAPI?.extensions?.onMessage) {
  window.electronAPI.extensions.onMessage((payload: ExtensionHostMessage) => {
    switch (payload.level) {
      case 'error':
        notificationStore.error(payload.message)
        break
      case 'warning':
        notificationStore.warning(payload.message)
        break
      default:
        notificationStore.info(payload.message)
        break
    }
  })
}

// 初始化 Sentry 渲染进程 (与主进程配合工作)
// 必须在 telemetry enable 之前初始化
Sentry.init({
  dsn: 'https://adc9e827519bec3b604975a644a3282a@o4510655959072768.ingest.us.sentry.io/4510655961563136',
  integrations: [
    Sentry.replayIntegration()
  ],
  // Session Replay 配置
  replaysSessionSampleRate: 0.1, // 10% 的会话采样率
  replaysOnErrorSampleRate: 1.0  // 错误时 100% 采样
})

// 同步遥测状态到主进程
if (settingsStore.isTelemetryEnabled && window.electronAPI?.telemetry) {
  window.electronAPI.telemetry.enable()
}

app.mount('#app')
