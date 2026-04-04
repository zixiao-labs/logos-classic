// ============ 代码智能相关类型 ============

// ============ Commit Analysis 相关类型 ============

/** Diff hunk */
export interface DiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  content: string
  addedLines: string[]
  removedLines: string[]
}

/** 文件变更 */
export interface FileChange {
  path: string
  changeType: 'added' | 'modified' | 'deleted' | 'renamed'
  oldPath?: string
  linesAdded: number
  linesRemoved: number
  hunks: DiffHunk[]
}

/** 审查建议严重程度 */
export type SuggestionSeverity = 'error' | 'warning' | 'info'

/** 审查建议类别 */
export type SuggestionCategory = 'security' | 'performance' | 'style' | 'complexity' | 'testing' | 'documentation'

/** 审查建议 */
export interface ReviewSuggestion {
  file: string
  line: number
  severity: SuggestionSeverity
  category: SuggestionCategory
  message: string
  suggestion?: string
  code?: string
}

/** 提交指标 */
export interface CommitMetrics {
  totalFilesChanged: number
  totalLinesAdded: number
  totalLinesRemoved: number
  largestFile: string
  largestFileChanges: number
  testFilesChanged: number
  configFilesChanged: number
}

/** 提交分析结果 */
export interface CommitAnalysis {
  commitHash: string
  commitMessage: string
  author: string
  date: string
  changedFiles: FileChange[]
  reviewSuggestions: ReviewSuggestion[]
  metrics: CommitMetrics
}

/** 位置 */
export interface Position {
  line: number
  column: number
}

/** 范围 */
export interface Range {
  start: Position
  end: Position
}

/** 补全项 */
export interface CompletionItem {
  label: string
  kind: number
  detail?: string
  documentation?: string | { value: string; isTrusted?: boolean }
  insertText: string
  insertTextRules?: number
  sortText?: string
  filterText?: string
  preselect?: boolean
  range?: {
    startLineNumber: number
    startColumn: number
    endLineNumber: number
    endColumn: number
  }
}

/** 补全结果 */
export interface CompletionResult {
  suggestions: CompletionItem[]
  incomplete?: boolean
}

/** 定义位置 */
export interface DefinitionLocation {
  uri: string
  range: Range
}

/** 引用位置 */
export interface ReferenceLocation {
  uri: string
  range: Range
  isDefinition?: boolean
}

/** 诊断信息 */
export interface Diagnostic {
  range: Range
  message: string
  severity: 'error' | 'warning' | 'info' | 'hint'
  code?: string | number
  source?: string
}

/** 悬停信息 */
export interface HoverInfo {
  contents: Array<{ value: string; language?: string }>
  range?: Range
}

/** 签名帮助 */
export interface SignatureHelp {
  signatures: Array<{
    label: string
    documentation?: string
    parameters: Array<{ label: string | [number, number]; documentation?: string }>
    activeParameter?: number
  }>
  activeSignature: number
  activeParameter: number
}

/** 内联提示 */
export interface InlayHint {
  position: Position
  label: string
  kind: 'type' | 'parameter'
  paddingLeft?: boolean
  paddingRight?: boolean
}

/** 重命名准备结果 */
export interface PrepareRenameResult {
  range: Range
  placeholder: string
}

/** 文本编辑 */
export interface TextEdit {
  range: Range
  newText: string
}

/** 工作区编辑 */
export interface WorkspaceEdit {
  changes: Record<string, TextEdit[]>
}

/** 重构动作 */
export interface RefactorAction {
  title: string
  kind: string
  description?: string
  isPreferred?: boolean
  disabled?: { reason: string }
}

/** 语言服务器状态 */
export interface LanguageServerStatus {
  language: string
  status: 'starting' | 'ready' | 'error' | 'stopped'
  message?: string
}

/** 索引阶段 */
export type IndexingPhase = 'idle' | 'scanning' | 'parsing' | 'indexing' | 'ready'

/** 索引进度 */
export interface IndexingProgress {
  phase: IndexingPhase
  message: string
  currentFile?: string
  processedFiles: number
  totalFiles: number
  percentage: number
  startTime?: number
  estimatedTimeRemaining?: number
}

/** 分析状态 */
export interface AnalysisStatus {
  isAnalyzing: boolean
  currentFile?: string
  queuedFiles: number
}

/** Logos 服务状态 */
export interface LSPServiceStatus {
  indexing: IndexingProgress
  analysis: AnalysisStatus
  servers: LanguageServerStatus[]
  diagnostics: {
    errors: number
    warnings: number
    hints: number
  }
}
