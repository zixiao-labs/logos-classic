/**
 * Debug store type definitions
 */

import type {
  SessionState,
  BreakpointType,
  BreakpointInfo,
  DebugConfig,
  Thread,
  StackFrame,
  Scope,
  Variable,
  WatchExpression,
  FunctionBreakpoint,
  CompoundConfig,
  DebugConsoleMessage,
  DebugSessionInfo,
  ExceptionFilterState,
  Source,
  DataBreakpoint,
  DataBreakpointAccessType,
  DataBreakpointInfoResult
} from '@shared/debug/types'

// Re-export shared types for consumers
export type {
  SessionState,
  BreakpointType,
  BreakpointInfo,
  DebugConfig,
  Thread,
  StackFrame,
  Scope,
  Variable,
  WatchExpression,
  FunctionBreakpoint,
  CompoundConfig,
  DebugConsoleMessage,
  DebugSessionInfo,
  ExceptionFilterState,
  Source,
  DataBreakpoint,
  DataBreakpointAccessType,
  DataBreakpointInfoResult
}

// Backward-compatible aliases for renamed types
export type DebugThread = Thread
export type DebugScope = Scope
export type DebugVariable = Variable
export type DebugSession = DebugSessionInfo
export type DebugSource = Source
export type LaunchConfig = DebugConfig

/** 检测到的调试器 */
export interface DetectedDebugger {
  type: string
  displayName: string
  confidence: 'high' | 'medium' | 'low'
  reason: string
}

/** 调试状态 */
export interface DebugState {
  // 会话
  sessions: DebugSessionInfo[]
  activeSessionId: string | null

  // 启动配置
  launchConfigurations: DebugConfig[]
  compoundConfigurations: CompoundConfig[]
  selectedConfigIndex: number
  workspaceFolder: string | null
  configSource: 'logos' | 'vscode' | null
  detectedDebuggers: DetectedDebugger[]
  autoDetectionDone: boolean

  // 断点
  breakpoints: Map<string, BreakpointInfo[]>  // filePath -> breakpoints
  functionBreakpoints: FunctionBreakpoint[]
  dataBreakpoints: DataBreakpoint[]

  // 适配器安装提示
  adapterInstallPrompt: { type: string; instructions: { steps: string[]; url?: string } } | null

  // 线程
  activeThreads: Thread[]
  threadStackFrames: Map<number, StackFrame[]>  // threadId -> stack frames

  // 栈帧
  currentThreadId: number | null
  currentFrameId: number | null
  stackFrames: StackFrame[]

  // 变量
  scopes: Scope[]
  variables: Map<number, Variable[]>  // variablesReference -> variables

  // 监视
  watchExpressions: WatchExpression[]

  // 异常断点过滤器
  exceptionFilters: ExceptionFilterState[]

  // 控制台
  consoleMessages: DebugConsoleMessage[]

  // UI状态
  isPanelVisible: boolean
  activePanel: 'variables' | 'watch' | 'callStack' | 'breakpoints' | 'console'
}
