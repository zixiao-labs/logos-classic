<script setup lang="ts">
/**
 * 编辑器视图
 * 集成 Monaco Editor 并与 editor store 联动
 */

import { ref, watch, onMounted, onUnmounted, computed, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import * as monaco from 'monaco-editor'
import { useEditorStore } from '@/stores/editor'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import { useDebugStore, type BreakpointInfo } from '@/stores/debug'
import { useIntelligenceStore } from '@/stores/intelligence'
import { useBlameStore } from '@/stores/blame'
import { useFileHistoryStore } from '@/stores/fileHistory'
import { useDiffStore } from '@/stores/diff'
import { getIntelligenceManager, destroyIntelligenceManager } from '@/services/lsp'
import { initializeMonacoLanguages } from '@/services/monaco/languageConfig'
import { registerExtensionProviders } from '@/services/extensions/extensionProviders'
import { InlineBlameProvider, injectBlameStyles, BlameHoverCard, FileHistoryPanel } from '@/components/GitLens'
import { registerDebugHoverProvider, disposeDebugHoverProvider } from '@/services/debug/debugHoverProvider'
import { BreakpointInlineWidget, type BreakpointEditMode } from '@/services/debug/BreakpointInlineWidget'
import { computeInlineValues } from '@/services/debug/inlineValuesProvider'
import { ExtractVariableDialog, ExtractMethodDialog, RenameDialog, RefactorPreviewPanel } from '@/components/Refactor'

// 初始化自定义语言支持（Vue, JSX, TSX）
initializeMonacoLanguages()

// 导入 MDUI 图标
import '@mdui/icons/chevron-right.js'
import '@mdui/icons/folder-open.js'
import '@mdui/icons/insert-drive-file.js'

const router = useRouter()
const editorStore = useEditorStore()
const fileExplorerStore = useFileExplorerStore()
const debugStore = useDebugStore()
const intelligenceStore = useIntelligenceStore()
const blameStore = useBlameStore()
const diffStore = useDiffStore()
const fileHistoryStore = useFileHistoryStore()
const editorContainer = ref<HTMLElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null
const models = new Map<string, monaco.editor.ITextModel>()

function toExtensionRange(range: monaco.IRange) {
  return {
    start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
    end: { line: range.endLineNumber - 1, character: range.endColumn - 1 }
  }
}

function notifyDocumentOpen(model: monaco.editor.ITextModel, content: string) {
  if (!window.electronAPI?.extensions?.notifyDocumentOpen) {
    return
  }
  const uri = model.uri.scheme === 'file' ? model.uri.fsPath : model.uri.toString()
  void window.electronAPI.extensions.notifyDocumentOpen({
    uri,
    languageId: model.getLanguageId(),
    content,
    version: model.getVersionId()
  })
}

function notifyDocumentChange(model: monaco.editor.ITextModel, content: string) {
  if (!window.electronAPI?.extensions?.notifyDocumentChange) {
    return
  }
  const uri = model.uri.scheme === 'file' ? model.uri.fsPath : model.uri.toString()
  void window.electronAPI.extensions.notifyDocumentChange({
    uri,
    languageId: model.getLanguageId(),
    content,
    version: model.getVersionId()
  })
}

function notifyDocumentClose(model: monaco.editor.ITextModel) {
  if (!window.electronAPI?.extensions?.notifyDocumentClose) {
    return
  }
  const uri = model.uri.scheme === 'file' ? model.uri.fsPath : model.uri.toString()
  void window.electronAPI.extensions.notifyDocumentClose({ uri })
}

function notifyActiveEditorChange(model: monaco.editor.ITextModel | null) {
  if (!window.electronAPI?.extensions?.notifyActiveEditorChange) {
    return
  }
  if (!model) {
    void window.electronAPI.extensions.notifyActiveEditorChange({ uri: null })
    return
  }
  const uri = model.uri.scheme === 'file' ? model.uri.fsPath : model.uri.toString()
  const selection = editor?.getSelection()
  void window.electronAPI.extensions.notifyActiveEditorChange({
    uri,
    selection: selection ? toExtensionRange(selection) : undefined
  })
}

function notifySelectionChange(model: monaco.editor.ITextModel | null, selection: monaco.IRange) {
  if (!window.electronAPI?.extensions?.notifySelectionChange || !model) {
    return
  }
  const uri = model.uri.scheme === 'file' ? model.uri.fsPath : model.uri.toString()
  void window.electronAPI.extensions.notifySelectionChange({
    uri,
    selection: toExtensionRange(selection)
  })
}

// 断点装饰器 ID 映射
const breakpointDecorations = new Map<string, string[]>() // filePath -> decoration IDs
const currentLineDecoration = ref<string[]>([]) // 当前执行行装饰器
const inlineValueDecorations = ref<string[]>([]) // 内联调试值装饰器
let activeBreakpointWidget: BreakpointInlineWidget | null = null

// Inline Blame Provider
let blameProvider: InlineBlameProvider | null = null

// 代码智能管理器
const intelligenceManager = getIntelligenceManager()

// 诊断更新防抖定时器
let diagnosticsTimer: ReturnType<typeof setTimeout> | null = null
// Blame 更新防抖定时器
let blameTimer: ReturnType<typeof setTimeout> | null = null

// 文件历史面板显示状态
const showFileHistoryPanel = ref(false)

// ============ 重构对话框状态 ============

import type { Position as RefactorPosition, Range as RefactorRange, WorkspaceEdit as RefactorWorkspaceEdit } from '@/types/intelligence'

const showExtractVariableDialog = ref(false)
const showExtractMethodDialog = ref(false)
const showRenameDialog = ref(false)
const showRefactorPreview = ref(false)

const refactorFilePath = ref('')
const refactorRange = ref<RefactorRange>({ start: { line: 0, column: 0 }, end: { line: 0, column: 0 } })
const refactorSelectedText = ref('')
const refactorCurrentName = ref('')
const refactorPosition = ref<RefactorPosition>({ line: 0, column: 0 })
const refactorPreviewTitle = ref('')
const refactorPreviewEdit = ref<RefactorWorkspaceEdit | null>(null)

// 应用 WorkspaceEdit 到 Monaco 模型
function applyWorkspaceEdit(edit: RefactorWorkspaceEdit) {
  for (const [filePath, edits] of Object.entries(edit.changes)) {
    const uri = monaco.Uri.file(filePath)
    const model = monaco.editor.getModel(uri)
    if (model) {
      model.pushEditOperations([], edits.map(e => ({
        range: new monaco.Range(
          e.range.start.line + 1,
          e.range.start.column + 1,
          e.range.end.line + 1,
          e.range.end.column + 1
        ),
        text: e.newText
      })), () => null)
    }
  }
}

// 处理提取变量/方法结果
function handleExtracted(edit: RefactorWorkspaceEdit) {
  refactorPreviewEdit.value = edit
  refactorPreviewTitle.value = '提取重构预览'
  showRefactorPreview.value = true
}

// 处理重命名结果
function handleRenamed(edit: RefactorWorkspaceEdit) {
  refactorPreviewEdit.value = edit
  refactorPreviewTitle.value = '重命名预览'
  showRefactorPreview.value = true
}

// 应用预览面板选择的编辑
function handlePreviewApply(edit: RefactorWorkspaceEdit) {
  applyWorkspaceEdit(edit)
}

// 当前活动标签页
const activeTab = computed(() => editorStore.activeTab)

// 创建或获取文件的 model
function getOrCreateModel(path: string, content: string, language: string): monaco.editor.ITextModel {
  if (models.has(path)) {
    return models.get(path)!
  }

  const modelUri = path.includes('://') ? monaco.Uri.parse(path) : monaco.Uri.file(path)
  const model = monaco.editor.createModel(
    content,
    language,
    modelUri
  )

  models.set(path, model)

  notifyDocumentOpen(model, content)

  // 为新打开的文件调用 openFile (用于 Daemon 语言)
  if (!path.includes('://')) {
    intelligenceManager.openFile(path, content)
  }

  return model
}

// 删除 model
function disposeModel(path: string) {
  const model = models.get(path)
  if (model) {
    notifyDocumentClose(model)
    model.dispose()
    models.delete(path)

    // 通知语言服务关闭文件
    if (!path.includes('://')) {
      intelligenceManager.closeFile(path)
    }
  }
}

// 初始化编辑器
function initEditor() {
  if (!editorContainer.value || editor) return

  // 禁用 Monaco 内置的 TypeScript 诊断（避免与 LSP/Smart Mode 冲突）
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ts = monaco.languages.typescript as any
  ts.typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: true,
    noSuggestionDiagnostics: true
  })

  ts.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: true,
    noSuggestionDiagnostics: true
  })

  // 定义主题
  monaco.editor.defineTheme('lsp-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#1e1e1e',
      'editor.foreground': '#d4d4d4',
      'editorLineNumber.foreground': '#858585',
      'editorCursor.foreground': '#aeafad',
      'editor.selectionBackground': '#264f78',
      'editor.lineHighlightBackground': '#2a2d2e'
    }
  })

  // 创建编辑器
  editor = monaco.editor.create(editorContainer.value, {
    theme: editorStore.config.theme,
    fontSize: editorStore.config.fontSize,
    fontFamily: editorStore.config.fontFamily,
    fontLigatures: editorStore.config.fontLigatures,
    minimap: { enabled: editorStore.config.minimap },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    tabSize: editorStore.config.tabSize,
    insertSpaces: editorStore.config.insertSpaces,
    wordWrap: editorStore.config.wordWrap,
    lineNumbers: editorStore.config.lineNumbers,
    renderWhitespace: 'selection',
    cursorBlinking: 'smooth',
    smoothScrolling: true,
    padding: { top: 8 },
    glyphMargin: true // 启用断点边距
  })

  registerExtensionProviders()

  // 监听内容变化
  editor.onDidChangeModelContent(() => {
    if (activeTab.value && editor) {
      const content = editor.getValue()
      editorStore.updateContent(activeTab.value.id, content)

      // 同步到代码智能服务
      intelligenceManager.syncFile(activeTab.value.path, content)

      const model = editor.getModel()
      if (model) {
        notifyDocumentChange(model, content)
      }

      // 防抖更新诊断
      if (diagnosticsTimer) {
        clearTimeout(diagnosticsTimer)
      }
      diagnosticsTimer = setTimeout(() => {
        const model = editor?.getModel()
        if (model) {
          intelligenceManager.updateDiagnostics(model)
        }
      }, 500)
    }
  })

  // 监听光标位置变化
  editor.onDidChangeCursorPosition((e) => {
    if (activeTab.value) {
      editorStore.updateCursorPosition(activeTab.value.id, {
        line: e.position.lineNumber,
        column: e.position.column
      })

      const selection = editor?.getSelection()
      if (selection) {
        notifySelectionChange(editor?.getModel() ?? null, selection)
      }

      // 防抖更新 blame 信息
      if (blameTimer) {
        clearTimeout(blameTimer)
      }
      blameTimer = setTimeout(() => {
        updateCurrentLineBlame(e.position.lineNumber)
      }, 150)
    }
  })

  // 注册快捷键
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    editorStore.saveCurrentFile()
  })

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyW, () => {
    if (activeTab.value) {
      editorStore.closeTab(activeTab.value.id)
    }
  })

  // 调试快捷键
  // F5 - 继续/开始调试
  editor.addCommand(monaco.KeyCode.F5, () => {
    if (debugStore.isDebugging) {
      if (debugStore.isPaused) {
        debugStore.continue()
      }
    } else if (debugStore.hasConfigurations && debugStore.selectedConfigIndex >= 0) {
      // 开始调试
      debugStore.debugConfiguration()
    }
  })

  // Ctrl+F5 - 运行（不调试）
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.F5, () => {
    if (!debugStore.isDebugging && debugStore.hasConfigurations && debugStore.selectedConfigIndex >= 0) {
      debugStore.runConfiguration()
    }
  })

  // F6 - 暂停
  editor.addCommand(monaco.KeyCode.F6, () => {
    if (debugStore.isRunning) {
      debugStore.pause()
    }
  })

  // Shift+F5 - 停止调试
  editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F5, () => {
    if (debugStore.isDebugging) {
      debugStore.stopDebugging()
    }
  })

  // F9 - 切换断点
  editor.addCommand(monaco.KeyCode.F9, () => {
    if (activeTab.value && editor) {
      const position = editor.getPosition()
      if (position) {
        toggleBreakpointAtLine(activeTab.value.path, position.lineNumber)
      }
    }
  })

  // F10 - 单步跳过
  editor.addCommand(monaco.KeyCode.F10, () => {
    if (debugStore.isPaused) {
      debugStore.stepOver()
    }
  })

  // F11 - 单步进入
  editor.addCommand(monaco.KeyCode.F11, () => {
    if (debugStore.isPaused) {
      debugStore.stepInto()
    }
  })

  // Shift+F11 - 单步跳出
  editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F11, () => {
    if (debugStore.isPaused) {
      debugStore.stepOut()
    }
  })

  // 监听行号点击以切换断点
  editor.onMouseDown((e) => {
    if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) {
      if (activeTab.value && e.target.position) {
        toggleBreakpointAtLine(activeTab.value.path, e.target.position.lineNumber)
      }
    }
  })

  // 初始加载当前标签页
  if (activeTab.value) {
    loadTabIntoEditor(activeTab.value)
  }

  // 初始化 Blame Provider
  blameProvider = new InlineBlameProvider(editor)

  // 注册重构相关的上下文菜单动作（基于 Monaco Code Actions）
  registerRefactorContextMenuActions(editor)

  // 注册 GitLens 相关的上下文菜单动作
  registerGitLensContextMenuActions(editor)

  // 注册调试悬停求值 provider
  registerDebugHoverProvider()

  // 注册条件断点上下文菜单
  registerBreakpointContextMenuActions(editor)
}

// 当编辑器容器可用时初始化
watch(editorContainer, (container) => {
  if (container && !editor) {
    nextTick(() => {
      initEditor()
    })
  }
})

onMounted(async () => {
  // 注入 blame 样式
  injectBlameStyles()

  initEditor()

  // 初始化代码智能服务
  await intelligenceManager.initialize()

  // 如果已有项目打开，则打开项目
  if (fileExplorerStore.rootPath) {
    await intelligenceManager.openProject(fileExplorerStore.rootPath)
    // 设置调试工作区并加载配置
    debugStore.setWorkspaceFolder(fileExplorerStore.rootPath)
    await debugStore.loadLaunchConfigurations()

    // 加载 .logos 项目级智能模式设置（.logos/settings.json），项目优先
    await intelligenceStore.loadFromProject(fileExplorerStore.rootPath)

    // 分析项目并根据 autoSelect 决定是否自动切换模式
    if (intelligenceStore.autoSelect) {
      await intelligenceStore.autoDetectMode()
    } else {
      // 即使不自动切换，也分析项目以显示信息
      await intelligenceStore.analyzeProject()
    }
  }
})

// 加载标签页到编辑器
function loadTabIntoEditor(tab: typeof activeTab.value) {
  if (!tab || !editor) return

  // 保存当前 model 的视图状态
  if (editorStore.activeTab) {
    const viewState = editor.saveViewState()
    if (viewState) {
      editorStore.saveViewState(editorStore.activeTabId!, viewState)
    }
  }

  // 获取或创建 model
  const model = getOrCreateModel(tab.path, tab.content, tab.language)
  editor.setModel(model)

  // 同步文件内容到代码智能服务
  intelligenceManager.syncFile(tab.path, tab.content)

  // 更新诊断
  intelligenceManager.updateDiagnostics(model)

  // 恢复视图状态
  if (tab.viewState) {
    editor.restoreViewState(tab.viewState as monaco.editor.ICodeEditorViewState)
  } else {
    // 设置光标位置
    editor.setPosition({
      lineNumber: tab.cursorPosition.line,
      column: tab.cursorPosition.column
    })
    editor.revealPositionInCenter({
      lineNumber: tab.cursorPosition.line,
      column: tab.cursorPosition.column
    })
  }

  editor.focus()
  notifyActiveEditorChange(model)

  // 加载 blame 数据
  loadBlameForFile(tab.path)
}

// ============ Blame 相关功能 ============

// 加载文件的 blame 数据
async function loadBlameForFile(filePath: string) {
  if (!fileExplorerStore.rootPath || !blameProvider) return

  // 只对 git 仓库中的文件加载 blame
  try {
    const isRepo = await window.electronAPI.git.isRepo(fileExplorerStore.rootPath)
    if (!isRepo) return

    // 检查文件是否在仓库中 (相对路径)
    const relativePath = filePath.replace(fileExplorerStore.rootPath + '/', '')
    if (relativePath.startsWith('..') || relativePath.startsWith('/')) return

    // 加载 blame 数据
    const blameData = await blameStore.loadBlame(fileExplorerStore.rootPath, relativePath)

    // 更新 provider
    if (blameStore.showInlineBlame) {
      blameProvider.setBlameData(blameData)
    }
  } catch (error) {
    console.error('Failed to load blame:', error)
  }
}

// 更新当前行的 blame 信息
async function updateCurrentLineBlame(lineNumber: number) {
  if (!activeTab.value || !fileExplorerStore.rootPath) return

  const relativePath = activeTab.value.path.replace(fileExplorerStore.rootPath + '/', '')
  await blameStore.updateCurrentLineBlame(fileExplorerStore.rootPath, relativePath, lineNumber)
}

// ============ 上下文菜单功能 ============

// 注册重构上下文菜单动作
function registerRefactorContextMenuActions(editorInstance: monaco.editor.IStandaloneCodeEditor) {
  editorInstance.addAction({
    id: 'logos.refactorMenu',
    label: '重构...',
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 10,
    run: () => {
      // 触发 Monaco 的 Code Action 菜单，并偏向 refactor 类别
      editorInstance.trigger('keyboard', 'editor.action.codeAction', { kind: 'refactor' })
    }
  })

  // 提取变量
  editorInstance.addAction({
    id: 'logos.extractVariable',
    label: '提取变量...',
    contextMenuGroupId: 'refactor',
    contextMenuOrder: 1,
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyV],
    run: () => {
      const selection = editorInstance.getSelection()
      const tab = activeTab.value
      if (!selection || !tab) return
      const selectedText = editorInstance.getModel()?.getValueInRange(selection) || ''
      if (!selectedText.trim()) return
      refactorFilePath.value = tab.path
      refactorRange.value = {
        start: { line: selection.startLineNumber - 1, column: selection.startColumn - 1 },
        end: { line: selection.endLineNumber - 1, column: selection.endColumn - 1 }
      }
      refactorSelectedText.value = selectedText
      showExtractVariableDialog.value = true
    }
  })

  // 提取方法
  editorInstance.addAction({
    id: 'logos.extractMethod',
    label: '提取方法...',
    contextMenuGroupId: 'refactor',
    contextMenuOrder: 2,
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyM],
    run: () => {
      const selection = editorInstance.getSelection()
      const tab = activeTab.value
      if (!selection || !tab) return
      const selectedText = editorInstance.getModel()?.getValueInRange(selection) || ''
      if (!selectedText.trim()) return
      refactorFilePath.value = tab.path
      refactorRange.value = {
        start: { line: selection.startLineNumber - 1, column: selection.startColumn - 1 },
        end: { line: selection.endLineNumber - 1, column: selection.endColumn - 1 }
      }
      refactorSelectedText.value = selectedText
      showExtractMethodDialog.value = true
    }
  })

  // 重命名符号
  editorInstance.addAction({
    id: 'logos.renameSymbol',
    label: '重命名符号...',
    contextMenuGroupId: 'refactor',
    contextMenuOrder: 3,
    keybindings: [monaco.KeyCode.F2],
    run: () => {
      const position = editorInstance.getPosition()
      const tab = activeTab.value
      if (!position || !tab) return
      const word = editorInstance.getModel()?.getWordAtPosition(position)
      refactorFilePath.value = tab.path
      refactorPosition.value = { line: position.lineNumber - 1, column: position.column - 1 }
      refactorCurrentName.value = word?.word || ''
      showRenameDialog.value = true
    }
  })
}

// 注册 GitLens 上下文菜单动作
function registerGitLensContextMenuActions(editorInstance: monaco.editor.IStandaloneCodeEditor) {
  // 查看文件历史
  editorInstance.addAction({
    id: 'gitlens.viewFileHistory',
    label: 'Git: View File History',
    contextMenuGroupId: 'gitlens',
    contextMenuOrder: 1,
    run: () => {
      if (activeTab.value && fileExplorerStore.rootPath) {
        const relativePath = activeTab.value.path.replace(fileExplorerStore.rootPath + '/', '')
        fileHistoryStore.loadFileHistory(fileExplorerStore.rootPath, relativePath)
        showFileHistoryPanel.value = true
      }
    }
  })

  // 查看行历史
  editorInstance.addAction({
    id: 'gitlens.viewLineHistory',
    label: 'Git: View Line History',
    contextMenuGroupId: 'gitlens',
    contextMenuOrder: 2,
    run: () => {
      if (activeTab.value && fileExplorerStore.rootPath && editorInstance) {
        const selection = editorInstance.getSelection()
        if (selection) {
          const startLine = selection.startLineNumber
          const endLine = selection.endLineNumber
          const relativePath = activeTab.value.path.replace(fileExplorerStore.rootPath + '/', '')
          fileHistoryStore.loadLineHistory(fileExplorerStore.rootPath, relativePath, startLine, endLine)
          showFileHistoryPanel.value = true
        }
      }
    }
  })

  // 与上一版本比较
  editorInstance.addAction({
    id: 'gitlens.compareWithPrevious',
    label: 'Git: Compare with Previous Revision',
    contextMenuGroupId: 'gitlens',
    contextMenuOrder: 3,
    run: async () => {
      if (activeTab.value && fileExplorerStore.rootPath) {
        const relativePath = activeTab.value.path.replace(fileExplorerStore.rootPath + '/', '')
        await diffStore.openDiff(fileExplorerStore.rootPath, relativePath, false)
        router.push('/diff')
      }
    }
  })

  // 切换 Inline Blame 显示
  editorInstance.addAction({
    id: 'gitlens.toggleInlineBlame',
    label: 'Git: Toggle Inline Blame',
    contextMenuGroupId: 'gitlens',
    contextMenuOrder: 4,
    keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.KeyB],
    run: () => {
      blameStore.toggleInlineBlame()
      if (blameProvider) {
        blameProvider.setEnabled(blameStore.showInlineBlame)
      }
    }
  })

  // 复制当前行的 Commit Hash
  editorInstance.addAction({
    id: 'gitlens.copyCommitHash',
    label: 'Git: Copy Commit Hash',
    contextMenuGroupId: 'gitlens',
    contextMenuOrder: 5,
    run: async () => {
      if (blameStore.currentLineBlame && !blameStore.currentLineBlame.isUncommitted) {
        await navigator.clipboard.writeText(blameStore.currentLineBlame.commitHash)
      }
    }
  })

  // 在 Git Graph 中显示
  editorInstance.addAction({
    id: 'gitlens.showInGitGraph',
    label: 'Git: Show in Git Graph',
    contextMenuGroupId: 'gitlens',
    contextMenuOrder: 6,
    run: () => {
      if (blameStore.currentLineBlame && !blameStore.currentLineBlame.isUncommitted) {
        const hash = blameStore.currentLineBlame.commitHash
        window.dispatchEvent(new CustomEvent('logos:revealInGitGraph', { detail: { hash } }))
      }
    }
  })
}

// 监听活动标签页变化
watch(() => editorStore.activeTabId, (newId) => {
  // Dispose inline breakpoint widget when switching tabs
  if (activeBreakpointWidget) {
    activeBreakpointWidget.dispose()
    activeBreakpointWidget = null
  }

  // Clear inline debug values when switching tabs
  clearInlineValues()

  if (newId && activeTab.value) {
    loadTabIntoEditor(activeTab.value)
  } else {
    notifyActiveEditorChange(null)
  }
})

// 处理外部导航请求
watch(() => editorStore.pendingNavigation, (target) => {
  if (!target || !editor || !activeTab.value) return
  if (activeTab.value.path !== target.path) return

  editor.setPosition({
    lineNumber: target.line,
    column: target.column
  })
  editor.revealPositionInCenter({
    lineNumber: target.line,
    column: target.column
  })
  editor.focus()
  editorStore.clearPendingNavigation()
})

// 监听标签页关闭
watch(() => editorStore.tabs.length, (newLen, oldLen) => {
  if (newLen < oldLen) {
    // 清理不再使用的 models
    const tabPaths = new Set(editorStore.tabs.map(t => t.path))
    for (const [path] of models) {
      if (!tabPaths.has(path)) {
        disposeModel(path)
      }
    }
  }
})

// 监听配置变化
watch(() => editorStore.config, (config) => {
  if (!editor) return

  editor.updateOptions({
    fontSize: config.fontSize,
    fontFamily: config.fontFamily,
    fontLigatures: config.fontLigatures,
    minimap: { enabled: config.minimap },
    tabSize: config.tabSize,
    insertSpaces: config.insertSpaces,
    wordWrap: config.wordWrap,
    lineNumbers: config.lineNumbers
  })

  monaco.editor.setTheme(config.theme)
}, { deep: true })

// 监听项目路径变化
watch(() => fileExplorerStore.rootPath, async (newPath, oldPath) => {
  if (oldPath) {
    await intelligenceManager.closeProject()
  }
  if (newPath) {
    await intelligenceManager.openProject(newPath)
    // 更新调试工作区并加载配置
    debugStore.setWorkspaceFolder(newPath)
    await debugStore.loadLaunchConfigurations()

    // 加载 .logos 项目级智能模式设置
    await intelligenceStore.loadFromProject(newPath)

    // 分析项目并根据 autoSelect 决定是否自动切换模式
    if (intelligenceStore.autoSelect) {
      await intelligenceStore.autoDetectMode()
    } else {
      await intelligenceStore.analyzeProject()
    }
  } else {
    debugStore.setWorkspaceFolder(null)
  }
})

// ============ 断点相关功能 ============

// 切换断点
async function toggleBreakpointAtLine(filePath: string, line: number) {
  await debugStore.toggleBreakpointAtLine(filePath, line)
  updateBreakpointDecorations(filePath)
}

// 更新断点装饰器
function updateBreakpointDecorations(filePath: string) {
  if (!editor) return

  const model = models.get(filePath)
  if (!model || model !== editor.getModel()) return

  const breakpoints = debugStore.getBreakpointsForFile(filePath)

  const decorations: monaco.editor.IModelDeltaDecoration[] = breakpoints.map(bp => ({
    range: new monaco.Range(bp.line, 1, bp.line, 1),
    options: {
      isWholeLine: false,
      glyphMarginClassName: getBreakpointGlyphClass(bp),
      glyphMarginHoverMessage: { value: getBreakpointHoverMessage(bp) },
      stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges
    }
  }))

  const oldDecorations = breakpointDecorations.get(filePath) || []
  const newDecorations = editor.deltaDecorations(oldDecorations, decorations)
  breakpointDecorations.set(filePath, newDecorations)
}

// 获取断点装饰器类名
function getBreakpointGlyphClass(bp: BreakpointInfo): string {
  if (!bp.enabled) return 'breakpoint-disabled'
  if (!bp.verified) return 'breakpoint-unverified'
  if (bp.condition) return 'breakpoint-conditional'
  if (bp.logMessage) return 'breakpoint-logpoint'
  return 'breakpoint'
}

// 获取断点悬停提示
function getBreakpointHoverMessage(bp: BreakpointInfo): string {
  let msg = `断点: 行 ${bp.line}`
  if (bp.condition) msg += `\n条件: ${bp.condition}`
  if (bp.hitCondition) msg += `\n命中条件: ${bp.hitCondition}`
  if (bp.logMessage) msg += `\n日志: ${bp.logMessage}`
  if (!bp.enabled) msg += '\n(已禁用)'
  if (!bp.verified) msg += '\n(未验证)'
  return msg
}

// 更新当前执行行
function updateCurrentLineDecoration(filePath: string, line: number | null) {
  if (!editor) return

  const model = models.get(filePath)
  if (!model || model !== editor.getModel()) return

  if (line === null) {
    // 清除执行行标记
    currentLineDecoration.value = editor.deltaDecorations(currentLineDecoration.value, [])
  } else {
    // 显示执行行标记
    currentLineDecoration.value = editor.deltaDecorations(currentLineDecoration.value, [{
      range: new monaco.Range(line, 1, line, 1),
      options: {
        isWholeLine: true,
        className: 'current-line-highlight',
        glyphMarginClassName: 'current-line-glyph'
      }
    }])

    // 滚动到当前行
    editor.revealLineInCenter(line)
  }
}

// 监听断点变化
watch(() => debugStore.allBreakpoints, () => {
  if (activeTab.value) {
    updateBreakpointDecorations(activeTab.value.path)
  }
}, { deep: true })

// 监听当前帧变化，更新执行行高亮
watch(() => debugStore.currentFrame, (frame) => {
  if (frame?.source?.path && activeTab.value?.path === frame.source.path) {
    updateCurrentLineDecoration(frame.source.path, frame.line)
  } else if (activeTab.value) {
    updateCurrentLineDecoration(activeTab.value.path, null)
  }
})

// 监听调试状态变化
watch(() => debugStore.isPaused, (isPaused) => {
  if (!isPaused && activeTab.value) {
    updateCurrentLineDecoration(activeTab.value.path, null)
    // Clear inline values when continuing
    clearInlineValues()
  }
})

// ============ 内联调试值 ============

/** 更新内联调试值装饰器 */
async function updateInlineValues() {
  if (!editor || !debugStore.isPaused || !debugStore.currentFrameId) {
    clearInlineValues()
    return
  }

  // Load scopes and variables for current frame
  await debugStore.loadScopes(debugStore.currentFrameId)
  for (const scope of debugStore.scopes) {
    if (!scope.expensive) {
      await debugStore.loadVariables(scope.variablesReference)
    }
  }

  const decorations = computeInlineValues(editor, debugStore.scopes, debugStore.variables)
  inlineValueDecorations.value = editor.deltaDecorations(
    inlineValueDecorations.value,
    decorations as monaco.editor.IModelDeltaDecoration[]
  )
}

/** 清除内联调试值 */
function clearInlineValues() {
  if (editor) {
    inlineValueDecorations.value = editor.deltaDecorations(inlineValueDecorations.value, [])
  }
}

// 监听当前帧变化，更新内联调试值
watch(() => debugStore.currentFrameId, (frameId) => {
  if (frameId && debugStore.isPaused) {
    updateInlineValues()
  } else {
    clearInlineValues()
  }
})

// ============ 条件断点内联编辑器 ============

function showBreakpointInlineEditor(
  editorInstance: monaco.editor.IStandaloneCodeEditor,
  line: number,
  mode: BreakpointEditMode,
  initialValue?: string
) {
  // Dispose existing widget
  if (activeBreakpointWidget) {
    activeBreakpointWidget.dispose()
    activeBreakpointWidget = null
  }

  const filePath = activeTab.value?.path
  if (!filePath) return

  activeBreakpointWidget = new BreakpointInlineWidget({
    editor: editorInstance,
    lineNumber: line,
    mode,
    initialValue,
    onAccept: async (acceptedMode: BreakpointEditMode, value: string) => {
      activeBreakpointWidget = null
      if (!value.trim()) return

      const existingBps = debugStore.getBreakpointsForFile(filePath)
      const existingBp = existingBps.find(bp => bp.line === line)

      const options: { condition?: string; hitCondition?: string; logMessage?: string } = {}
      if (acceptedMode === 'expression') {
        options.condition = value
      } else if (acceptedMode === 'hitCount') {
        options.hitCondition = value
      } else if (acceptedMode === 'logMessage') {
        options.logMessage = value
      }

      const api = window.electronAPI?.debug
      if (!api) return

      if (existingBp) {
        // Edit existing breakpoint
        const result = await api.editBreakpoint(existingBp.id, options)
        if (result.success && result.data) {
          debugStore.updateBreakpoint(result.data)
        }
      } else {
        // Create new breakpoint with options
        const result = await api.setBreakpoint(filePath, line, options)
        if (result.success && result.data) {
          debugStore.addBreakpoint(result.data)
        }
      }
      updateBreakpointDecorations(filePath)
    },
    onCancel: () => {
      activeBreakpointWidget = null
    }
  })

  activeBreakpointWidget.show()
}

/** Step-in 目标选择器 — 使用 Monaco QuickInput */
function showStepInTargetsPicker(
  editorInstance: monaco.editor.IStandaloneCodeEditor,
  targets: Array<{ id: number; label: string; line?: number; column?: number }>
) {
  const quickInput = editorInstance.getContribution('editor.controller.quickInput') as any
  if (!quickInput) {
    // Fallback: just step into the first target
    debugStore.stepIntoTarget(targets[0].id)
    return
  }

  // Use Monaco's built-in quick pick API via action
  const items = targets.map(t => ({
    label: t.label,
    detail: t.line ? `行 ${t.line}` : undefined,
    targetId: t.id
  }))

  // Create a simple selection overlay
  const overlay = document.createElement('div')
  overlay.className = 'step-in-targets-picker'
  const list = document.createElement('div')
  list.className = 'step-in-targets-list'
  for (const item of items) {
    const entry = document.createElement('div')
    entry.className = 'step-in-targets-item'
    entry.textContent = item.label + (item.detail ? ` (${item.detail})` : '')
    entry.addEventListener('click', () => {
      debugStore.stepIntoTarget(item.targetId)
      overlay.remove()
    })
    list.appendChild(entry)
  }
  overlay.appendChild(list)

  // Close on outside click or Escape
  const closeOverlay = () => overlay.remove()
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeOverlay()
  })
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeOverlay()
      document.removeEventListener('keydown', onKey)
    }
  }
  document.addEventListener('keydown', onKey)

  document.body.appendChild(overlay)
}

function registerBreakpointContextMenuActions(editorInstance: monaco.editor.IStandaloneCodeEditor) {
  editorInstance.addAction({
    id: 'debug.addConditionalBreakpoint',
    label: '添加条件断点...',
    contextMenuGroupId: 'debug',
    contextMenuOrder: 1,
    run: () => {
      const position = editorInstance.getPosition()
      if (position) {
        showBreakpointInlineEditor(editorInstance, position.lineNumber, 'expression')
      }
    }
  })

  editorInstance.addAction({
    id: 'debug.addLogpoint',
    label: '添加日志点...',
    contextMenuGroupId: 'debug',
    contextMenuOrder: 2,
    run: () => {
      const position = editorInstance.getPosition()
      if (position) {
        showBreakpointInlineEditor(editorInstance, position.lineNumber, 'logMessage')
      }
    }
  })

  editorInstance.addAction({
    id: 'debug.editBreakpointCondition',
    label: '编辑断点...',
    contextMenuGroupId: 'debug',
    contextMenuOrder: 3,
    precondition: undefined,
    run: () => {
      const position = editorInstance.getPosition()
      if (!position || !activeTab.value) return

      const filePath = activeTab.value.path
      const existingBps = debugStore.getBreakpointsForFile(filePath)
      const existingBp = existingBps.find(bp => bp.line === position.lineNumber)

      if (existingBp) {
        let mode: BreakpointEditMode = 'expression'
        let initialValue = ''
        if (existingBp.logMessage) {
          mode = 'logMessage'
          initialValue = existingBp.logMessage
        } else if (existingBp.hitCondition) {
          mode = 'hitCount'
          initialValue = existingBp.hitCondition
        } else if (existingBp.condition) {
          mode = 'expression'
          initialValue = existingBp.condition
        }
        showBreakpointInlineEditor(editorInstance, position.lineNumber, mode, initialValue)
      } else {
        showBreakpointInlineEditor(editorInstance, position.lineNumber, 'expression')
      }
    }
  })

  // 运行到光标
  editorInstance.addAction({
    id: 'debug.runToCursor',
    label: '运行到光标',
    contextMenuGroupId: 'debug',
    contextMenuOrder: 4,
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.F10],
    precondition: undefined,
    run: () => {
      if (!debugStore.isPaused || !activeTab.value) return
      const position = editorInstance.getPosition()
      if (position) {
        debugStore.runToCursor(activeTab.value.path, position.lineNumber)
      }
    }
  })

  // Step Into 目标选择
  editorInstance.addAction({
    id: 'debug.stepIntoTarget',
    label: '单步进入目标...',
    contextMenuGroupId: 'debug',
    contextMenuOrder: 5,
    precondition: undefined,
    run: async () => {
      if (!debugStore.isPaused) return
      const targets = await debugStore.getStepInTargets()
      if (targets.length === 0) {
        // No targets available, fall back to regular step into
        await debugStore.stepInto()
        return
      }
      if (targets.length === 1) {
        await debugStore.stepIntoTarget(targets[0].id)
        return
      }
      // Show quick pick for multiple targets
      showStepInTargetsPicker(editorInstance, targets)
    }
  })
}

// 监听 inline blame 显示状态变化
watch(() => blameStore.showInlineBlame, (show) => {
  if (blameProvider) {
    blameProvider.setEnabled(show)
  }
})

onUnmounted(() => {
  // 清理诊断定时器
  if (diagnosticsTimer) {
    clearTimeout(diagnosticsTimer)
    diagnosticsTimer = null
  }

  // 清理 blame 定时器
  if (blameTimer) {
    clearTimeout(blameTimer)
    blameTimer = null
  }

  // 清理 blame provider
  if (blameProvider) {
    blameProvider.dispose()
    blameProvider = null
  }

  // 清理所有 models
  for (const [path] of models) {
    disposeModel(path)
  }

  // 销毁编辑器
  editor?.dispose()

  // 清理代码智能服务
  destroyIntelligenceManager()

  // 清理调试悬停 provider
  disposeDebugHoverProvider()

  // 清理断点内联编辑器
  if (activeBreakpointWidget) {
    activeBreakpointWidget.dispose()
    activeBreakpointWidget = null
  }
})
</script>

<template>
  <div class="editor-view">
    <!-- 有打开的文件 -->
    <template v-if="editorStore.tabs.length > 0">
      <!-- 面包屑 -->
      <div class="breadcrumb" v-if="activeTab">
        <span class="breadcrumb-item">
          {{ activeTab.path.split('/').slice(-3, -1).join(' / ') }}
        </span>
        <mdui-icon-chevron-right class="separator"></mdui-icon-chevron-right>
        <span class="breadcrumb-item current">{{ activeTab.filename }}</span>
      </div>

      <!-- 编辑器和文件历史并排布局 -->
      <div class="editor-with-history">
        <!-- 编辑器容器 -->
        <div ref="editorContainer" class="editor-container"></div>

        <!-- 文件历史面板 -->
        <Transition name="slide">
          <div v-if="showFileHistoryPanel" class="file-history-sidebar">
            <FileHistoryPanel
              :file-path="activeTab?.path"
              @close="showFileHistoryPanel = false"
              @select-commit="(hash) => console.log('Selected commit:', hash)"
            />
          </div>
        </Transition>
      </div>
    </template>

    <!-- 无打开的文件 -->
    <div v-else class="empty-state">
      <div class="welcome">
        <h1>Logos</h1>
        <p>博士，是我的哨音惊扰了您吗？不是便好。这首曲子的名字？无名，只是闲暇时的即兴之作罢了。</p>

        <div class="actions">
          <mdui-button variant="tonal" @click="$emit('openFolder')">
            <mdui-icon-folder-open slot="icon"></mdui-icon-folder-open>
            打开文件夹
          </mdui-button>
        </div>

        <div class="recent-files" v-if="editorStore.recentFiles.length > 0">
          <h3>最近打开</h3>
          <ul>
            <li
              v-for="file in editorStore.recentFiles.slice(0, 5)"
              :key="file"
              @click="editorStore.openFile(file)"
            >
              <mdui-icon-insert-drive-file></mdui-icon-insert-drive-file>
              {{ file.split('/').pop() }}
              <span class="file-path">{{ file }}</span>
            </li>
          </ul>
        </div>

        <div class="shortcuts">
          <h3>快捷键</h3>
          <div class="shortcut-grid">
            <div class="shortcut">
              <kbd>⌘</kbd> + <kbd>S</kbd>
              <span>保存</span>
            </div>
            <div class="shortcut">
              <kbd>⌘</kbd> + <kbd>W</kbd>
              <span>关闭标签</span>
            </div>
            <div class="shortcut">
              <kbd>⌘</kbd> + <kbd>P</kbd>
              <span>快速打开</span>
            </div>
            <div class="shortcut">
              <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd>
              <span>命令面板</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Blame Hover 卡片 -->
    <BlameHoverCard
      v-if="blameStore.hoveredCommit"
      :commit="blameStore.hoveredCommit"
      :position="blameStore.hoverCardPosition || { x: 0, y: 0 }"
      :visible="blameStore.showHoverCard"
      @close="blameStore.hideCommitHoverCard()"
      @view-commit="(hash) => console.log('View commit:', hash)"
      @view-file-history="() => console.log('View file history')"
      @copy-hash="(hash) => console.log('Copied hash:', hash)"
    />

    <!-- 重构对话框 -->
    <ExtractVariableDialog
      v-model="showExtractVariableDialog"
      :file-path="refactorFilePath"
      :range="refactorRange"
      :selected-text="refactorSelectedText"
      @extracted="handleExtracted"
    />

    <ExtractMethodDialog
      v-model="showExtractMethodDialog"
      :file-path="refactorFilePath"
      :range="refactorRange"
      :selected-text="refactorSelectedText"
      @extracted="handleExtracted"
    />

    <RenameDialog
      v-model="showRenameDialog"
      :file-path="refactorFilePath"
      :position="refactorPosition"
      :current-name="refactorCurrentName"
      @renamed="handleRenamed"
    />

    <RefactorPreviewPanel
      v-model="showRefactorPreview"
      :workspace-edit="refactorPreviewEdit"
      :title="refactorPreviewTitle"
      @apply="handlePreviewApply"
      @cancel="refactorPreviewEdit = null"
    />
  </div>
</template>

<!-- Global styles for Monaco Editor decorations (must not be scoped) -->
<style>
/* 断点装饰器样式 */
.breakpoint {
  background: #e51400;
  border-radius: 50%;
  width: 12px !important;
  height: 12px !important;
  margin-left: 4px;
  margin-top: 4px;
}

.breakpoint-disabled {
  background: #848484;
  border-radius: 50%;
  width: 12px !important;
  height: 12px !important;
  margin-left: 4px;
  margin-top: 4px;
  opacity: 0.6;
}

.breakpoint-unverified {
  background: #848484;
  border-radius: 50%;
  width: 12px !important;
  height: 12px !important;
  margin-left: 4px;
  margin-top: 4px;
  border: 1px dashed #e51400;
  box-sizing: border-box;
}

.breakpoint-conditional {
  background: #e51400;
  border-radius: 50%;
  width: 12px !important;
  height: 12px !important;
  margin-left: 4px;
  margin-top: 4px;
}

.breakpoint-conditional::after {
  content: '?';
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: bold;
  color: white;
  height: 100%;
}

.breakpoint-logpoint {
  background: #007acc;
  border-radius: 4px;
  width: 12px !important;
  height: 12px !important;
  margin-left: 4px;
  margin-top: 4px;
}

.breakpoint-logpoint::after {
  content: 'L';
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 8px;
  font-weight: bold;
  color: white;
  height: 100%;
}

/* 当前执行行高亮 */
.current-line-highlight {
  background: rgba(255, 238, 0, 0.15) !important;
}

.current-line-glyph {
  background: #ffcc00;
  width: 0;
  height: 0;
  border-left: 8px solid #ffcc00;
  border-top: 5px solid transparent;
  border-bottom: 5px solid transparent;
  margin-left: 3px;
  margin-top: 5px;
}

/* 确保行号区域有足够空间显示断点 */
.monaco-editor .margin-view-overlays .line-numbers {
  padding-right: 8px;
}

/* 悬停时显示断点区域 */
.monaco-editor .margin-view-overlays .glyph-margin:hover {
  cursor: pointer;
}

/* 内联调试值 */
.debug-inline-value {
  color: var(--mdui-color-on-surface-variant, rgba(150, 150, 150, 0.8));
  background: rgba(255, 200, 0, 0.13);
  font-style: italic;
  font-size: 0.9em;
  margin-left: 8px;
  padding: 0 4px;
  border-radius: 3px;
}

/* Step-in 目标选择器 */
.step-in-targets-picker {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 120px;
  background: rgba(0, 0, 0, 0.25);
}

.step-in-targets-list {
  background: var(--mdui-color-surface-container-high, #2d2d2d);
  border: 1px solid var(--mdui-color-outline-variant, #444);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  min-width: 280px;
  max-width: 450px;
  overflow: hidden;
}

.step-in-targets-item {
  padding: 8px 16px;
  font-size: 13px;
  color: var(--mdui-color-on-surface, #e0e0e0);
  cursor: pointer;
  transition: background 0.1s;
}

.step-in-targets-item:hover {
  background: var(--mdui-color-primary, #bb86fc);
  color: var(--mdui-color-on-primary, #000);
}
</style>

<style scoped>
.editor-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--mdui-color-surface);
}

.breadcrumb {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 16px;
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
  background: var(--mdui-color-surface);
  border-bottom: 1px solid var(--mdui-color-outline-variant);
}

.breadcrumb-item {
  padding: 2px 4px;
  border-radius: 4px;
}

.breadcrumb-item:not(.current):hover {
  background: var(--mdui-color-surface-container-high);
  cursor: pointer;
}

.breadcrumb-item.current {
  color: var(--mdui-color-on-surface);
}

.separator {
  font-size: 16px;
  color: var(--mdui-color-outline);
}

.editor-container {
  flex: 1;
  overflow: hidden;
}

.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  background: var(--mdui-color-surface);
}

.welcome {
  text-align: center;
  max-width: 600px;
  padding: 32px;
}

.welcome h1 {
  font-size: 2.5rem;
  font-weight: 300;
  margin: 0 0 8px 0;
  color: var(--mdui-color-on-surface);
}

.welcome > p {
  color: var(--mdui-color-on-surface-variant);
  margin: 0 0 32px 0;
}

.actions {
  margin-bottom: 48px;
}

.recent-files,
.shortcuts {
  text-align: left;
  margin-top: 32px;
}

.recent-files h3,
.shortcuts h3 {
  font-size: 14px;
  font-weight: 500;
  text-transform: uppercase;
  color: var(--mdui-color-on-surface-variant);
  margin: 0 0 12px 0;
}

.recent-files ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.recent-files li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.1s;
}

.recent-files li:hover {
  background: var(--mdui-color-surface-container-high);
}

.recent-files li mdui-icon-insert-drive-file {
  font-size: 18px;
  color: var(--mdui-color-on-surface-variant);
}

.file-path {
  flex: 1;
  text-align: right;
  font-size: 12px;
  color: var(--mdui-color-outline);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shortcut-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
}

.shortcut {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  background: var(--mdui-color-surface-container);
  border-radius: 8px;
  font-size: 13px;
}

.shortcut kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  background: var(--mdui-color-surface-container-high);
  border-radius: 4px;
  font-family: inherit;
  font-size: 12px;
  color: var(--mdui-color-on-surface);
}

.shortcut span {
  margin-left: auto;
  color: var(--mdui-color-on-surface-variant);
}

/* 编辑器和文件历史并排布局 */
.editor-with-history {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.editor-with-history .editor-container {
  flex: 1;
  min-width: 0;
}

/* 文件历史侧边栏 */
.file-history-sidebar {
  width: 320px;
  min-width: 280px;
  max-width: 400px;
  border-left: 1px solid var(--mdui-color-outline-variant);
  background: var(--mdui-color-surface);
  overflow: hidden;
}

/* 滑入滑出动画 */
.slide-enter-active,
.slide-leave-active {
  transition: transform 0.2s ease, opacity 0.2s ease;
}

.slide-enter-from,
.slide-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

.slide-enter-to,
.slide-leave-from {
  transform: translateX(0);
  opacity: 1;
}
</style>
