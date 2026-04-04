/**
 * Debug store — re-exports from the modular src/stores/debug/ directory.
 *
 * The store has been split into:
 *   debug/types.ts   — DebugState interface and all exported types/aliases
 *   debug/index.ts   — Pinia store definition
 *
 * All existing import paths (`@/stores/debug`) continue to work unchanged.
 */
export { useDebugStore } from './debug/index'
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
  DataBreakpointInfoResult,
  DebugThread,
  DebugScope,
  DebugVariable,
  DebugSession,
  DebugSource,
  LaunchConfig,
  DetectedDebugger,
  DebugState
} from './debug/index'
