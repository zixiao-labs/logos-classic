/**
 * useBreakpoints — Composable encapsulating all breakpoint-related logic for the editor.
 *
 * Extracted from EditorView.vue. Manages:
 *  - Breakpoint decorations (glyph margin)
 *  - Current execution-line decoration
 *  - Inline debug values
 *  - Conditional-breakpoint inline editor (BreakpointInlineWidget)
 *  - Step-in-targets picker
 *  - Breakpoint context-menu actions
 *
 * Note: `editor` is provided as a getter `() => monaco.editor.IStandaloneCodeEditor | null`
 * because EditorView uses a plain `let` variable (not a Ref) for the editor instance.
 * `models` is the shared file-path → ITextModel map owned by EditorView.
 */

import { ref, watch } from 'vue'
import type { ComputedRef } from 'vue'
import * as monaco from 'monaco-editor'
import type { EditorTab } from '@/types'
import { useDebugStore, type BreakpointInfo } from '@/stores/debug'
import { BreakpointInlineWidget, type BreakpointEditMode } from '@/services/debug/BreakpointInlineWidget'
import { computeInlineValues } from '@/services/debug/inlineValuesProvider'

export function useBreakpoints(
  getEditor: () => monaco.editor.IStandaloneCodeEditor | null,
  models: Map<string, monaco.editor.ITextModel>,
  activeTab: ComputedRef<EditorTab | null>,
  debugStore: ReturnType<typeof useDebugStore>
) {
  // ============ State ============

  /** filePath → decoration IDs for breakpoint glyphs */
  const breakpointDecorations = new Map<string, string[]>()

  /** Decoration IDs for the current execution-line highlight */
  const currentLineDecoration = ref<string[]>([])

  /** Decoration IDs for inline debug values */
  const inlineValueDecorations = ref<string[]>([])

  /** The currently open BreakpointInlineWidget, if any */
  let activeBreakpointWidget: BreakpointInlineWidget | null = null

  // ============ Breakpoint decorations ============

  /** Toggle a breakpoint at the given file path and line number. */
  async function toggleBreakpointAtLine(filePath: string, line: number) {
    await debugStore.toggleBreakpointAtLine(filePath, line)
    updateBreakpointDecorations(filePath)
  }

  /** Redraw the glyph-margin breakpoint decorations for a given file. */
  function updateBreakpointDecorations(filePath: string) {
    const editor = getEditor()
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

  /** Return the CSS class name for a breakpoint glyph. */
  function getBreakpointGlyphClass(bp: BreakpointInfo): string {
    if (!bp.enabled) return 'breakpoint-disabled'
    if (!bp.verified) return 'breakpoint-unverified'
    if (bp.condition) return 'breakpoint-conditional'
    if (bp.logMessage) return 'breakpoint-logpoint'
    return 'breakpoint'
  }

  /** Return the markdown hover message for a breakpoint. */
  function getBreakpointHoverMessage(bp: BreakpointInfo): string {
    let msg = `断点: 行 ${bp.line}`
    if (bp.condition) msg += `\n条件: ${bp.condition}`
    if (bp.hitCondition) msg += `\n命中条件: ${bp.hitCondition}`
    if (bp.logMessage) msg += `\n日志: ${bp.logMessage}`
    if (!bp.enabled) msg += '\n(已禁用)'
    if (!bp.verified) msg += '\n(未验证)'
    return msg
  }

  // ============ Current execution-line decoration ============

  /** Show or clear the current-execution-line highlight for the given file and line. */
  function updateCurrentLineDecoration(filePath: string, line: number | null) {
    const editor = getEditor()
    if (!editor) return

    const model = models.get(filePath)
    if (!model || model !== editor.getModel()) return

    if (line === null) {
      // Clear execution-line marker
      currentLineDecoration.value = editor.deltaDecorations(currentLineDecoration.value, [])
    } else {
      // Show execution-line marker
      currentLineDecoration.value = editor.deltaDecorations(currentLineDecoration.value, [{
        range: new monaco.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: 'current-line-highlight',
          glyphMarginClassName: 'current-line-glyph'
        }
      }])

      // Scroll to current line
      editor.revealLineInCenter(line)
    }
  }

  // ============ Inline debug values ============

  /** Compute and render inline variable values for the current debug frame. */
  async function updateInlineValues() {
    const editor = getEditor()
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

  /** Remove all inline debug value decorations. */
  function clearInlineValues() {
    const editor = getEditor()
    if (editor) {
      inlineValueDecorations.value = editor.deltaDecorations(inlineValueDecorations.value, [])
    }
  }

  // ============ Conditional-breakpoint inline editor ============

  /** Open the BreakpointInlineWidget at the given line in the given mode. */
  function showBreakpointInlineEditor(
    editorInstance: monaco.editor.IStandaloneCodeEditor,
    line: number,
    mode: BreakpointEditMode,
    initialValue?: string
  ) {
    // Dispose any existing widget first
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

  // ============ Step-in targets picker ============

  /** Show a quick-pick overlay for choosing a step-in target. */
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

  // ============ Context-menu actions ============

  /** Register all breakpoint-related context-menu actions on a Monaco editor instance. */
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

  // ============ Watchers ============

  // Update breakpoint decorations whenever the breakpoint list changes
  watch(() => debugStore.allBreakpoints, () => {
    if (activeTab.value) {
      updateBreakpointDecorations(activeTab.value.path)
    }
  }, { deep: true })

  // Update execution-line highlight when the current debug frame changes
  watch(() => debugStore.currentFrame, (frame) => {
    if (frame?.source?.path && activeTab.value?.path === frame.source.path) {
      updateCurrentLineDecoration(frame.source.path, frame.line)
    } else if (activeTab.value) {
      updateCurrentLineDecoration(activeTab.value.path, null)
    }
  })

  // Clear execution-line highlight and inline values when the debug session resumes
  watch(() => debugStore.isPaused, (isPaused) => {
    if (!isPaused && activeTab.value) {
      updateCurrentLineDecoration(activeTab.value.path, null)
      clearInlineValues()
    }
  })

  // Update inline values when the active frame changes
  watch(() => debugStore.currentFrameId, (frameId) => {
    if (frameId && debugStore.isPaused) {
      updateInlineValues()
    } else {
      clearInlineValues()
    }
  })

  // ============ Cleanup ============

  /** Dispose the active BreakpointInlineWidget, if any. Call when unmounting or switching tabs. */
  function disposeBreakpointWidget() {
    if (activeBreakpointWidget) {
      activeBreakpointWidget.dispose()
      activeBreakpointWidget = null
    }
  }

  return {
    toggleBreakpointAtLine,
    updateBreakpointDecorations,
    updateCurrentLineDecoration,
    updateInlineValues,
    clearInlineValues,
    showBreakpointInlineEditor,
    showStepInTargetsPicker,
    registerBreakpointContextMenuActions,
    disposeBreakpointWidget,
  }
}
