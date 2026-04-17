import type { Router } from 'vue-router'
import type { Command } from '@/components/CommandPalette.vue'
import { useEditorStore } from '@/stores/editor'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import { useThemeStore } from '@/stores/theme'
import { useNotificationStore } from '@/stores/notification'
import { useIntelligenceStore } from '@/stores/intelligence'
import { useWorkspaceStore } from '@/stores/workspace'
import { useDebugStore } from '@/stores/debug'

export interface CommandDependencies {
  router: Router
  editorStore: ReturnType<typeof useEditorStore>
  fileExplorerStore: ReturnType<typeof useFileExplorerStore>
  themeStore: ReturnType<typeof useThemeStore>
  notificationStore: ReturnType<typeof useNotificationStore>
  intelligenceStore: ReturnType<typeof useIntelligenceStore>
  workspaceStore: ReturnType<typeof useWorkspaceStore>
  debugStore: ReturnType<typeof useDebugStore>
  toggleSidebar: () => void
  toggleTerminalPanel: () => void
  openCommandPalette: () => void
  openQuickOpen: () => void
  showLSPSetupDialog: () => void
}

/**
 * Return the Monaco editor that currently holds text focus, or `null` if none does.
 *
 * Does not fall back to an arbitrary editor — menu-dispatched Edit/Go actions must not
 * target a stale editor when focus is on a non-Monaco control (search box, dialog, etc.).
 */
function getFocusedEditor(monaco: typeof import('monaco-editor')): import('monaco-editor').editor.ICodeEditor | null {
  return monaco.editor.getEditors().find(e => e.hasTextFocus()) ?? null
}

/**
 * Run a Monaco Editor action against the focused editor, or fall back to the native
 * clipboard/undo behavior for a focused <input>/<textarea>/contentEditable element so
 * that menu-dispatched Edit commands work on non-Monaco inputs (e.g. the top search box).
 */
type NativeEditCommand = 'cut' | 'copy' | 'paste' | 'undo' | 'redo' | 'selectAll'

function runEditCommand(
  monacoAction: (editor: import('monaco-editor').editor.ICodeEditor) => void,
  nativeFallback?: NativeEditCommand
): () => void {
  return () => {
    void import('monaco-editor').then(monaco => {
      const editor = getFocusedEditor(monaco)
      if (editor) {
        monacoAction(editor)
        return
      }
      if (!nativeFallback) return
      const el = document.activeElement as HTMLElement | null
      if (!el) return
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
      const editable = isInput || el.isContentEditable
      if (!editable) return
      if (nativeFallback === 'selectAll' && isInput) {
        ;(el as HTMLInputElement | HTMLTextAreaElement).select()
        return
      }
      try {
        document.execCommand(nativeFallback)
      } catch {
        // 某些浏览器安全策略下 execCommand 可能抛错；静默忽略
      }
    })
  }
}

/**
 * Build the application's command definitions using the provided dependencies.
 *
 * @param deps - Dependency bag (stores, router, and UI callbacks) used to create each command's action and availability predicates
 * @returns An array of Command objects representing the app's commands for the command palette and keyboard shortcuts
 */
export function createAppCommands(deps: CommandDependencies): Command[] {
  const hasActiveTab = () => Boolean(deps.editorStore.activeTabId)
  const hasMultipleTabs = () => deps.editorStore.tabs.length > 1
  const hasDirtyTabs = () => deps.editorStore.dirtyTabs.length > 0
  const hasTabs = () => deps.editorStore.tabs.length > 0

  return [
    {
      id: 'workbench.action.showCommands',
      title: '显示命令面板',
      description: '搜索并运行命令',
      category: '搜索',
      shortcut: 'Cmd+Shift+P',
      action: () => deps.openCommandPalette()
    },
    {
      id: 'workbench.action.quickOpen',
      title: '快速打开文件',
      description: '按名称搜索并打开文件',
      category: '搜索',
      shortcut: 'Cmd+P',
      action: () => deps.openQuickOpen()
    },
    {
      id: 'file.openFolder',
      title: '打开文件夹',
      description: '选择并打开一个工作区文件夹',
      category: '文件',
      shortcut: 'Cmd+O',
      action: () => deps.fileExplorerStore.openFolder()
    },
    {
      id: 'file.save',
      title: '保存文件',
      description: '保存当前打开的文件',
      category: '文件',
      shortcut: 'Cmd+S',
      when: hasActiveTab,
      action: () => deps.editorStore.saveCurrentFile()
    },
    {
      id: 'file.saveAll',
      title: '保存全部文件',
      description: '保存所有已修改的文件',
      category: '文件',
      shortcut: 'Cmd+Shift+S',
      when: hasDirtyTabs,
      action: () => deps.editorStore.saveAllFiles()
    },
    {
      id: 'file.clearRecentFiles',
      title: '清除最近文件',
      description: '清空最近打开的文件记录',
      category: '文件',
      action: () => {
        deps.editorStore.clearRecentFiles()
        deps.notificationStore.success('已清除最近文件')
      }
    },
    {
      id: 'file.closeTab',
      title: '关闭当前标签页',
      description: '关闭当前打开的文件标签',
      category: '文件',
      shortcut: 'Cmd+W',
      when: hasActiveTab,
      action: () => {
        if (deps.editorStore.activeTabId) {
          deps.editorStore.closeTab(deps.editorStore.activeTabId)
        }
      }
    },
    {
      id: 'file.closeAllTabs',
      title: '关闭所有标签页',
      description: '关闭所有打开的文件',
      category: '文件',
      shortcut: 'Cmd+K Cmd+W',
      when: hasTabs,
      action: () => deps.editorStore.closeAllTabs()
    },
    {
      id: 'view.toggleSidebar',
      title: '切换侧边栏',
      description: '显示或隐藏侧边栏',
      category: '视图',
      shortcut: 'Cmd+B',
      action: () => deps.toggleSidebar()
    },
    {
      id: 'view.toggleTerminal',
      title: '切换终端面板',
      description: '显示或隐藏底部终端',
      category: '视图',
      shortcut: 'Ctrl+`',
      action: () => deps.toggleTerminalPanel()
    },
    {
      id: 'view.openSettings',
      title: '打开设置',
      description: '进入设置页面',
      category: '视图',
      shortcut: 'Cmd+,',
      action: () => deps.router.push('/settings')
    },
    {
      id: 'view.openDevOps',
      title: '打开 DevOps',
      description: '进入 DevOps 面板',
      category: '视图',
      shortcut: 'Cmd+Shift+D',
      action: () => deps.router.push('/devops')
    },
    {
      id: 'view.toggleTheme',
      title: '切换深浅色主题',
      description: '在深色/浅色模式之间切换',
      category: '视图',
      shortcut: 'Cmd+K Cmd+T',
      action: () => deps.themeStore.toggleTheme()
    },
    {
      id: 'view.nextTab',
      title: '下一个标签页',
      description: '切换到下一个打开的标签页',
      category: '导航',
      shortcut: 'Ctrl+Tab',
      when: hasMultipleTabs,
      action: () => deps.editorStore.nextTab()
    },
    {
      id: 'view.prevTab',
      title: '上一个标签页',
      description: '切换到上一个打开的标签页',
      category: '导航',
      shortcut: 'Ctrl+Shift+Tab',
      when: hasMultipleTabs,
      action: () => deps.editorStore.prevTab()
    },
    // ============ 编辑 ============
    {
      id: 'edit.undo',
      title: '撤销',
      description: '撤销上一步操作',
      category: '编辑',
      shortcut: 'Cmd+Z',
      action: runEditCommand(editor => editor.trigger('keyboard', 'undo', {}), 'undo')
    },
    {
      id: 'edit.redo',
      title: '重做',
      description: '重做上一步操作',
      category: '编辑',
      shortcut: 'Cmd+Shift+Z',
      action: runEditCommand(editor => editor.trigger('keyboard', 'redo', {}), 'redo')
    },
    {
      id: 'edit.cut',
      title: '剪切',
      description: '剪切选中内容',
      category: '编辑',
      shortcut: 'Cmd+X',
      action: runEditCommand(
        editor => editor.trigger('keyboard', 'editor.action.clipboardCutAction', {}),
        'cut'
      )
    },
    {
      id: 'edit.copy',
      title: '复制',
      description: '复制选中内容',
      category: '编辑',
      shortcut: 'Cmd+C',
      action: runEditCommand(
        editor => editor.trigger('keyboard', 'editor.action.clipboardCopyAction', {}),
        'copy'
      )
    },
    {
      id: 'edit.paste',
      title: '粘贴',
      description: '粘贴剪贴板内容',
      category: '编辑',
      shortcut: 'Cmd+V',
      action: runEditCommand(
        editor => editor.trigger('keyboard', 'editor.action.clipboardPasteAction', {}),
        'paste'
      )
    },
    {
      id: 'edit.find',
      title: '查找',
      description: '在当前文件中查找',
      category: '编辑',
      shortcut: 'Cmd+F',
      action: () => {
        // 在 Monaco 中触发查找
        import('monaco-editor').then(monaco => {
          const editor = getFocusedEditor(monaco)
          if (editor) {
            editor.trigger('menu', 'actions.find', null)
          }
        })
      }
    },
    {
      id: 'edit.replace',
      title: '替换',
      description: '在当前文件中替换',
      category: '编辑',
      shortcut: 'Cmd+H',
      action: () => {
        import('monaco-editor').then(monaco => {
          const editor = getFocusedEditor(monaco)
          if (editor) {
            editor.trigger('menu', 'editor.action.startFindReplaceAction', null)
          }
        })
      }
    },
    // ============ 选择 ============
    {
      id: 'selection.selectAll',
      title: '全选',
      description: '选中所有内容',
      category: '选择',
      shortcut: 'Cmd+A',
      action: runEditCommand(
        editor => editor.trigger('keyboard', 'editor.action.selectAll', {}),
        'selectAll'
      )
    },
    {
      id: 'selection.expandSelection',
      title: '展开选区',
      description: '向外扩展选中区域',
      category: '选择',
      action: () => {
        import('monaco-editor').then(monaco => {
          const editor = getFocusedEditor(monaco)
          if (editor) {
            editor.trigger('menu', 'editor.action.smartSelect.expand', null)
          }
        })
      }
    },
    {
      id: 'selection.shrinkSelection',
      title: '缩小选区',
      description: '向内缩小选中区域',
      category: '选择',
      action: () => {
        import('monaco-editor').then(monaco => {
          const editor = getFocusedEditor(monaco)
          if (editor) {
            editor.trigger('menu', 'editor.action.smartSelect.shrink', null)
          }
        })
      }
    },
    // ============ 视图: 缩放 ============
    {
      id: 'view.zoomIn',
      title: '放大',
      description: '增大编辑器缩放级别',
      category: '视图',
      shortcut: 'Cmd+=',
      action: () => window.electronAPI?.zoom?.zoomIn?.()
    },
    {
      id: 'view.zoomOut',
      title: '缩小',
      description: '减小编辑器缩放级别',
      category: '视图',
      shortcut: 'Cmd+-',
      action: () => window.electronAPI?.zoom?.zoomOut?.()
    },
    {
      id: 'view.resetZoom',
      title: '重置缩放',
      description: '恢复默认缩放级别',
      category: '视图',
      shortcut: 'Cmd+0',
      action: () => window.electronAPI?.zoom?.resetZoom?.()
    },
    // ============ 转到 ============
    {
      id: 'go.goToLine',
      title: '转到行',
      description: '跳转到指定行号',
      category: '转到',
      shortcut: 'Ctrl+G',
      action: () => {
        import('monaco-editor').then(monaco => {
          const editor = getFocusedEditor(monaco)
          if (editor) {
            editor.trigger('menu', 'editor.action.gotoLine', null)
          }
        })
      }
    },
    {
      id: 'go.goToSymbol',
      title: '转到符号',
      description: '跳转到文件中的符号',
      category: '转到',
      shortcut: 'Cmd+Shift+O',
      action: () => {
        import('monaco-editor').then(monaco => {
          const editor = getFocusedEditor(monaco)
          if (editor) {
            editor.trigger('menu', 'editor.action.quickOutline', null)
          }
        })
      }
    },
    // ============ 帮助 ============
    {
      id: 'help.about',
      title: '关于 Logos',
      description: '显示关于信息',
      category: '帮助',
      action: async () => {
        const version = await window.electronAPI?.getVersion?.() ?? '未知'
        deps.notificationStore.info(`Logos IDE v${version}`)
      }
    },
    {
      id: 'help.feedback',
      title: '发送反馈',
      description: '报告问题或提交反馈',
      category: '帮助',
      action: () => {
        window.electronAPI?.openExternal?.('https://github.com/zixiao-labs/logos/issues')
      }
    },
    // ============ 工作区 ============
    {
      id: 'workspace.addFolder',
      title: '添加文件夹到工作区',
      description: '向当前工作区添加一个新的文件夹',
      category: '工作区',
      action: async () => {
        await deps.workspaceStore.addFolder()
      }
    },
    {
      id: 'workspace.saveAs',
      title: '另存为工作区...',
      description: '将当前多文件夹工作区保存为文件',
      category: '工作区',
      action: async () => {
        try {
          const saved = await deps.workspaceStore.saveWorkspaceAs()
          if (saved) {
            deps.notificationStore.success('工作区已保存')
          }
        } catch (error) {
          console.error('Failed to save workspace:', error)
          deps.notificationStore.error('保存工作区失败')
        }
      }
    },
    // ============ 智能系统 ============
    {
      id: 'intelligence.reloadIndex',
      title: '重新加载智能索引',
      description: '重新触发当前项目的完整索引',
      category: '智能',
      action: async () => {
        deps.notificationStore.success('正在重新加载智能索引...')
        try {
          await deps.intelligenceStore.reloadIndex()
          deps.notificationStore.success('智能索引已重新加载')
        } catch (error) {
          console.error('Failed to reload index:', error)
          deps.notificationStore.error('重新加载智能索引失败')
        }
      }
    },
    {
      id: 'intelligence.reloadWithExternalLSP',
      title: '使用外部语言服务器重新加载',
      description: '配置外部 LSP 并重新加载智能服务',
      category: '智能',
      action: () => {
        deps.showLSPSetupDialog()
      }
    },
    // ============ 运行 / 调试 ============
    {
      id: 'run.stopDebugging',
      title: '停止调试',
      description: '停止当前调试会话',
      category: '运行',
      shortcut: 'Shift+F5',
      when: () => deps.debugStore.isDebugging,
      action: () => deps.debugStore.stopDebugging()
    },
    {
      id: 'run.continue',
      title: '继续',
      description: '从断点继续执行',
      category: '运行',
      shortcut: 'F5',
      when: () => deps.debugStore.isDebugging,
      action: () => deps.debugStore.continue()
    },
    {
      id: 'run.stepOver',
      title: '单步跳过',
      description: '执行当前行后在下一行暂停',
      category: '运行',
      shortcut: 'F10',
      when: () => deps.debugStore.isDebugging,
      action: () => deps.debugStore.stepOver()
    },
    {
      id: 'run.stepInto',
      title: '单步进入',
      description: '进入被调用的函数',
      category: '运行',
      shortcut: 'F11',
      when: () => deps.debugStore.isDebugging,
      action: () => deps.debugStore.stepInto()
    },
    {
      id: 'run.stepOut',
      title: '单步跳出',
      description: '执行至当前函数返回',
      category: '运行',
      shortcut: 'Shift+F11',
      when: () => deps.debugStore.isDebugging,
      action: () => deps.debugStore.stepOut()
    }
  ]
}