// ============ 调试相关类型 ============

/** 更新状态 */
export type UpdateStatus =
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

/** 更新信息 */
export interface UpdateInfo {
  version: string
  releaseDate?: string
  releaseNotes?: string | Array<{ version: string; note: string }>
}

/** 下载进度 */
export interface ProgressInfo {
  total: number
  delta: number
  transferred: number
  percent: number
  bytesPerSecond: number
}

/** 更新状态 */
export interface UpdateState {
  status: UpdateStatus
  info?: UpdateInfo
  progress?: ProgressInfo
  error?: string
}

/** 调试器类型 */
export type DebuggerType = 'node' | 'chrome' | 'gdb' | 'lldb' | 'python' | 'go'

/** 调试会话状态 */
export type SessionState = 'initializing' | 'running' | 'stopped' | 'terminated'

/** 断点类型 */
export type BreakpointType = 'line' | 'conditional' | 'logpoint' | 'function' | 'exception' | 'data'

/** 源文件 */
export interface DebugSource {
  name?: string
  path?: string
  sourceReference?: number
}

/** 断点信息 */
export interface BreakpointInfo {
  id: string
  verified: boolean
  source: DebugSource
  line: number
  column?: number
  enabled: boolean
  condition?: string
  hitCondition?: string
  logMessage?: string
  type: BreakpointType
}

/** 调试配置 */
export interface DebugConfig {
  type: DebuggerType | string
  request: 'launch' | 'attach'
  name: string
  program?: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  [key: string]: unknown
}

/** 调试会话 */
export interface DebugSession {
  id: string
  name: string
  type: DebuggerType | string
  state: SessionState
  config: DebugConfig
  threads: DebugThread[]
  currentThreadId?: number
  currentFrameId?: number
}

/** 调试线程 */
export interface DebugThread {
  id: number
  name: string
}

/** 栈帧 */
export interface DebugStackFrame {
  id: number
  name: string
  source?: DebugSource
  line: number
  column: number
  presentationHint?: 'normal' | 'label' | 'subtle'
  canRestart?: boolean
}

/** 作用域 */
export interface DebugScope {
  name: string
  variablesReference: number
  expensive: boolean
}

/** 变量 */
export interface DebugVariable {
  name: string
  value: string
  type?: string
  variablesReference: number
  namedVariables?: number
  indexedVariables?: number
}

/** 表达式求值结果 */
export interface EvaluateResult {
  result: string
  type?: string
  variablesReference: number
  namedVariables?: number
  indexedVariables?: number
  memoryReference?: string
}

/** 监视表达式 */
export interface WatchExpression {
  id: string
  expression: string
  result?: EvaluateResult
  error?: string
}

/** 调试控制台消息 */
export interface DebugConsoleMessage {
  type: 'input' | 'output' | 'error' | 'warning' | 'info'
  message: string
  timestamp: number
  source?: string
  line?: number
}

/** 启动配置文件 */
export interface LaunchConfigFile {
  version: string
  configurations: DebugConfig[]
  compounds?: Array<{
    name: string
    configurations: string[]
    stopAll?: boolean
  }>
}

/** 调试适配器类型 */
export type AdapterType = 'node' | 'python' | 'cppdbg' | 'lldb' | 'go'

/** 数据断点访问类型 */
export type DataBreakpointAccessType = 'read' | 'write' | 'readWrite'

/** 数据断点信息查询结果 */
export interface DataBreakpointInfoResult {
  dataId: string | null
  description: string
  accessTypes?: DataBreakpointAccessType[]
  canPersist?: boolean
}

/** 数据断点 (Watchpoint) */
export interface DataBreakpoint {
  id: string
  dataId: string
  name: string
  accessType?: DataBreakpointAccessType
  condition?: string
  hitCondition?: string
  enabled: boolean
  verified: boolean
}

/** 适配器安装指引 */
export interface AdapterInstallInstructions {
  steps: string[]
  url?: string
}

/** 调试适配器信息 */
export interface AdapterInfo {
  type: AdapterType
  displayName: string
  languages: string[]
  installed: boolean
  version?: string
  binaryPath?: string
  description?: string
}

/** 检测到的调试器 */
export interface DetectedDebugger {
  type: AdapterType
  displayName: string
  confidence: 'high' | 'medium' | 'low'
  reason: string
}
