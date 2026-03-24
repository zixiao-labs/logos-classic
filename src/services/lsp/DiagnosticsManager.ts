/**
 * 诊断管理器
 * 负责管理 Monaco Editor 的诊断信息（错误、警告等）
 * 支持多来源诊断合并，避免不同诊断路径之间的竞争和覆盖
 */

import * as monaco from 'monaco-editor'
import type { Diagnostic } from '@/types/intelligence.ts'

/** Monaco marker 所有者标识 */
const MARKER_OWNER = 'intelligence'

/**
 * 生成去重键：同一位置、同一消息视为重复
 */
function makeDedupKey(marker: monaco.editor.IMarkerData): string {
  return `${marker.startLineNumber}:${marker.startColumn}:${marker.endLineNumber}:${marker.endColumn}:${marker.message}`
}

/**
 * 来源优先级 — 数字越小优先级越高
 * 外部 LSP 结果通常更准确，优先保留
 */
const SOURCE_PRIORITY: Record<string, number> = {
  'lsp': 0,
  'daemon-push': 1,
  'daemon-pull': 2,
  'wasm-lsp': 3,
  'native': 4,
  'intelligence': 5,
}

function getSourcePriority(source: string): number {
  return SOURCE_PRIORITY[source] ?? 10
}

export class DiagnosticsManager {
  /** uri → (source → markers) */
  private sourceMarkers: Map<string, Map<string, monaco.editor.IMarkerData[]>> = new Map()

  /**
   * 为指定来源设置诊断（多来源合并）
   * 只更新该来源的诊断，然后合并所有来源到 Monaco
   */
  setDiagnosticsForSource(
    model: monaco.editor.ITextModel,
    source: string,
    diagnostics: Diagnostic[],
  ): void {
    const uri = model.uri.toString()
    const markers: monaco.editor.IMarkerData[] = diagnostics.map(diag => ({
      severity: this.convertSeverity(diag.severity),
      startLineNumber: diag.range.start.line,
      startColumn: diag.range.start.column,
      endLineNumber: diag.range.end.line,
      endColumn: diag.range.end.column,
      message: diag.message,
      code: diag.code?.toString(),
      source: diag.source || source,
    }))

    // 更新该来源
    let perSource = this.sourceMarkers.get(uri)
    if (!perSource) {
      perSource = new Map()
      this.sourceMarkers.set(uri, perSource)
    }
    perSource.set(source, markers)

    // 合并所有来源并应用到 Monaco
    this.applyMergedMarkers(model)
  }

  /**
   * 清除指定来源的诊断
   */
  clearSourceDiagnostics(model: monaco.editor.ITextModel, source: string): void {
    const uri = model.uri.toString()
    const perSource = this.sourceMarkers.get(uri)
    if (perSource) {
      perSource.delete(source)
      if (perSource.size === 0) {
        this.sourceMarkers.delete(uri)
      }
    }
    this.applyMergedMarkers(model)
  }

  /**
   * 设置诊断信息（兼容旧接口，使用 'native' 来源）
   */
  setDiagnostics(model: monaco.editor.ITextModel, diagnostics: Diagnostic[]): void {
    this.setDiagnosticsForSource(model, 'native', diagnostics)
  }

  /**
   * 清除指定模型的所有来源诊断
   */
  clearDiagnostics(model: monaco.editor.ITextModel): void {
    const uri = model.uri.toString()
    this.sourceMarkers.delete(uri)
    monaco.editor.setModelMarkers(model, MARKER_OWNER, [])
  }

  /**
   * 清除所有诊断信息
   */
  clearAll(): void {
    this.sourceMarkers.clear()
    monaco.editor.getModels().forEach(model => {
      monaco.editor.setModelMarkers(model, MARKER_OWNER, [])
    })
  }

  /**
   * 获取指定模型的合并后诊断
   */
  getDiagnostics(model: monaco.editor.ITextModel): monaco.editor.IMarkerData[] {
    return this.getMergedMarkers(model.uri.toString())
  }

  /**
   * 获取诊断统计
   */
  getStats(): { errors: number; warnings: number; hints: number } {
    let errors = 0
    let warnings = 0
    let hints = 0

    for (const [uri] of this.sourceMarkers) {
      const merged = this.getMergedMarkers(uri)
      for (const marker of merged) {
        switch (marker.severity) {
          case monaco.MarkerSeverity.Error:
            errors++
            break
          case monaco.MarkerSeverity.Warning:
            warnings++
            break
          case monaco.MarkerSeverity.Hint:
          case monaco.MarkerSeverity.Info:
            hints++
            break
        }
      }
    }

    return { errors, warnings, hints }
  }

  /**
   * 合并所有来源的 markers，同位置同消息去重（保留高优先级来源）
   */
  private getMergedMarkers(uri: string): monaco.editor.IMarkerData[] {
    const perSource = this.sourceMarkers.get(uri)
    if (!perSource) return []

    // 去重：相同位置+消息保留优先级更高的来源
    const seen = new Map<string, { marker: monaco.editor.IMarkerData; priority: number }>()

    for (const [source, markers] of perSource) {
      const priority = getSourcePriority(source)
      for (const marker of markers) {
        const key = makeDedupKey(marker)
        const existing = seen.get(key)
        if (!existing || priority < existing.priority) {
          seen.set(key, { marker, priority })
        }
      }
    }

    return Array.from(seen.values()).map(v => v.marker)
  }

  /**
   * 将合并后的 markers 应用到 Monaco Editor
   */
  private applyMergedMarkers(model: monaco.editor.ITextModel): void {
    const merged = this.getMergedMarkers(model.uri.toString())
    monaco.editor.setModelMarkers(model, MARKER_OWNER, merged)
  }

  /**
   * 转换诊断严重性
   */
  private convertSeverity(severity: Diagnostic['severity']): monaco.MarkerSeverity {
    switch (severity) {
      case 'error':
        return monaco.MarkerSeverity.Error
      case 'warning':
        return monaco.MarkerSeverity.Warning
      case 'info':
        return monaco.MarkerSeverity.Info
      case 'hint':
        return monaco.MarkerSeverity.Hint
    }
  }

  /**
   * 销毁
   */
  dispose(): void {
    this.clearAll()
  }
}
