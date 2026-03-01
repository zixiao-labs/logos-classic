/**
 * Debug Service - Main entry point for debugging functionality
 * Orchestrates debug sessions, breakpoints, and coordinates with UI
 * Delegates configuration management to ConfigurationManager
 */
import { EventEmitter } from 'events'
import { BrowserWindow } from 'electron'
import { ChildProcess, spawn } from 'child_process'
import * as crypto from 'crypto'
import { DAPClient } from './DAPClient'
import { SocketTransport } from './transports/socketTransport'
import { getAdapterManager } from './adapters'
import { ensureJsDebugServer, launchJsDebugServer } from './adapters/jsDebugManager'
import type { AdapterType, AdapterInfo, DetectedDebugger } from './adapters'
import { ConfigurationManager } from './configurationManager'
import { BreakpointManager } from './breakpointManager'
import { WatchExpressionManager } from './watchExpressionManager'
import { DataBreakpointManager } from './dataBreakpointManager'
import type {
  DebugSession,
  DebugConfig,
  LaunchConfig,
  AttachConfig,
  SessionState,
  BreakpointInfo,
  WatchExpression,
  EvaluateResult,
  StackFrame,
  Scope,
  Variable,
  Thread,
  LaunchConfigFile,
  DebugConsoleMessage,
  DataBreakpoint,
  DataBreakpointAccessType,
  DataBreakpointInfoResult
} from './types'

// Re-export stripJsonComments for backward compatibility
export { stripJsonComments } from './configurationManager'

export class DebugService extends EventEmitter {
  /** Guard timeout for waitForInitialized — prevents hanging if an adapter never sends 'initialized'. */
  private static readonly INITIALIZED_TIMEOUT_MS = 10_000

  private sessions: Map<string, { session: DebugSession; client: DAPClient; process?: ChildProcess; workspaceFolder: string }> = new Map()
  private activeSessionId?: string
  private getMainWindow: () => BrowserWindow | null
  private configManager: ConfigurationManager
  private breakpointManager: BreakpointManager
  private watchManager: WatchExpressionManager
  private dataBreakpointManager: DataBreakpointManager

  constructor(getMainWindow: () => BrowserWindow | null) {
    super()
    this.getMainWindow = getMainWindow
    this.configManager = new ConfigurationManager()
    this.breakpointManager = new BreakpointManager(
      (channel, data) => this.sendToRenderer(channel, data),
      (event, ...args) => { this.emit(event, ...args) },
      (sessionId) => this.getSessionEntry(sessionId)
    )
    this.watchManager = new WatchExpressionManager(
      (channel, data) => this.sendToRenderer(channel, data),
      (expression, frameId, context) => this.evaluate(expression, frameId, context)
    )
    this.dataBreakpointManager = new DataBreakpointManager(
      (channel, data) => this.sendToRenderer(channel, data),
      (sessionId) => this.getSessionEntry(sessionId)
    )
  }

  /**
   * Set the currently active file path for variable substitution
   */
  setActiveFile(filePath: string | null): void {
    this.configManager.setActiveFile(filePath)
  }

  /**
   * Get the currently active file path
   */
  getActiveFile(): string | null {
    return this.configManager.getActiveFile()
  }

  // ============ Session Management ============

  /**
   * Start a new debug session
   */
  async startSession(config: DebugConfig, workspaceFolder: string): Promise<DebugSession> {
    const sessionId = this.generateSessionId()

    // Create session object
    const session: DebugSession = {
      id: sessionId,
      name: config.name,
      type: config.type,
      state: 'initializing' as SessionState,
      config,
      threads: [],
      currentThreadId: undefined,
      currentFrameId: undefined
    }

    // Execute preLaunchTask if configured
    const preLaunchTask = config.preLaunchTask as string | undefined
    if (preLaunchTask) {
      await this.executePreLaunchTask(preLaunchTask, workspaceFolder)
    }

    // Start the debug adapter based on type
    const { client, process: adapterProcess } = await this.startDebugAdapter(config, workspaceFolder)

    // Store session
    this.sessions.set(sessionId, { session, client, process: adapterProcess, workspaceFolder })

    // Set up event handlers
    this.setupClientEventHandlers(sessionId, client)

    // Initialize the debug adapter
    try {
      const capabilities = await client.initialize(config.type)
      session.capabilities = capabilities

      // Send launch/attach immediately after initialize — do NOT await the response yet.
      // Per DAP spec: the adapter defers responding to launch/attach until it receives
      // configurationDone. Awaiting launch before configurationDone deadlocks for 30 s.
      //
      // js-debug uses internal type identifiers 'pwa-node' / 'pwa-chrome'. VS Code's
      // extension host normally performs this alias mapping before forwarding to the
      // adapter. Since Logos talks to js-debug directly it must do the mapping itself.
      const launchOrAttachPromise = config.request === 'launch'
        ? client.launch(this.remapJsDebugType(this.prepareLaunchArgs(config as LaunchConfig, workspaceFolder)))
        : client.attach(this.remapJsDebugType(this.prepareAttachArgs(config as AttachConfig, workspaceFolder)))

      // Wait for the adapter to emit the 'initialized' event, which signals it is ready
      // to receive breakpoint configuration before execution begins.
      await this.waitForInitialized(client)

      // Set breakpoints now that the adapter is in the configuration phase
      await this.breakpointManager.syncAllToAdapter(sessionId)

      // Signal configuration complete — this unblocks the adapter's launch/attach response
      await client.configurationDone()

      // Now the adapter has responded (or will very shortly respond) to launch/attach
      await launchOrAttachPromise

      // Update session state
      session.state = 'running' as SessionState
      this.activeSessionId = sessionId

      this.emit('sessionCreated', session)
      this.emit('sessionStateChanged', sessionId, session.state)
      this.sendToRenderer('debug:sessionCreated', session)

      return session
    } catch (error) {
      // Clean up on error
      this.sessions.delete(sessionId)
      client.stop()
      throw error
    }
  }

  /**
   * Stop a debug session
   */
  async stopSession(sessionId?: string): Promise<void> {
    const id = sessionId ?? this.activeSessionId
    if (!id) return

    const entry = this.sessions.get(id)
    if (!entry) return

    const { session, client, process: adapterProcess } = entry

    try {
      if (session.state !== 'terminated') {
        if (session.config.request === 'attach') {
          await client.disconnect(false, false)
        } else {
          await client.terminate()
        }
      }
    } catch {
      // Ignore errors during termination
    }

    client.stop()
    if (adapterProcess) {
      adapterProcess.kill()
    }

    session.state = 'terminated' as SessionState
    this.sessions.delete(id)

    if (this.activeSessionId === id) {
      // Switch to another session if available
      const remaining = Array.from(this.sessions.keys())
      this.activeSessionId = remaining.length > 0 ? remaining[0] : undefined
    }

    this.emit('sessionTerminated', id)
    this.emit('sessionStateChanged', id, 'terminated')
    this.sendToRenderer('debug:sessionTerminated', id)
  }

  /**
   * Disconnect a debug session without terminating the debuggee
   */
  async disconnectSession(sessionId?: string): Promise<void> {
    const id = sessionId ?? this.activeSessionId
    if (!id) return

    const entry = this.sessions.get(id)
    if (!entry) return

    const { session, client } = entry

    try {
      if (session.state !== 'terminated') {
        await client.disconnect(false, false)
      }
    } catch {
      // Ignore errors during disconnect
    }

    client.stop()
    session.state = 'terminated' as SessionState
    this.sessions.delete(id)

    if (this.activeSessionId === id) {
      const remaining = Array.from(this.sessions.keys())
      this.activeSessionId = remaining.length > 0 ? remaining[0] : undefined
    }

    this.emit('sessionTerminated', id)
    this.emit('sessionStateChanged', id, 'terminated')
    this.sendToRenderer('debug:sessionTerminated', id)
  }

  /**
   * Restart the debug session
   */
  async restartSession(sessionId?: string): Promise<void> {
    const id = sessionId ?? this.activeSessionId
    if (!id) return

    const entry = this.sessions.get(id)
    if (!entry) return

    const { session, client } = entry

    try {
      if (session.capabilities?.supportsRestartRequest) {
        await client.restart()
        session.state = 'running' as SessionState
        this.emit('sessionStateChanged', id, session.state)
        this.sendToRenderer('debug:sessionStateChanged', { sessionId: id, state: session.state })
      } else {
        // Restart by stopping and starting again
        const config = session.config
        const workspaceFolder = entry.workspaceFolder
        await this.stopSession(id)
        await this.startSession(config, workspaceFolder)
      }
    } catch (error) {
      console.error('Failed to restart session:', error)
      throw error
    }
  }

  /**
   * Get all sessions
   */
  getSessions(): DebugSession[] {
    return Array.from(this.sessions.values()).map(e => e.session)
  }

  /**
   * Get active session
   */
  getActiveSession(): DebugSession | undefined {
    return this.activeSessionId ? this.sessions.get(this.activeSessionId)?.session : undefined
  }

  /**
   * Set active session
   */
  setActiveSession(sessionId: string): void {
    if (this.sessions.has(sessionId)) {
      this.activeSessionId = sessionId
      this.sendToRenderer('debug:activeSessionChanged', sessionId)
    }
  }

  // ============ Execution Control ============

  /**
   * Continue execution
   */
  async continue(sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1
    await client.continue(threadId)
  }

  /**
   * Pause execution
   */
  async pause(sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1
    await client.pause(threadId)
  }

  /**
   * Step over (next line)
   */
  async stepOver(sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1
    await client.next(threadId)
  }

  /**
   * Step into
   */
  async stepInto(sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1
    await client.stepIn(threadId)
  }

  /**
   * Step out
   */
  async stepOut(sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1
    await client.stepOut(threadId)
  }

  /**
   * Restart frame
   */
  async restartFrame(frameId: number, sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    await entry.client.restartFrame(frameId)
  }

  /**
   * Run to cursor — set a temporary breakpoint, continue, then remove the breakpoint
   */
  async runToCursor(filePath: string, line: number, sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1

    // Add a temporary breakpoint
    const tempBp = await this.setBreakpoint(filePath, line)

    // Use a one-time listener on the client to remove the temp breakpoint on next stop
    const cleanup = () => { this.removeBreakpoint(tempBp.id) }
    const onStopped = () => {
      cleanup()
      client.removeListener('stopped', onStopped)
      client.removeListener('terminated', onTerminated)
    }
    const onTerminated = () => {
      cleanup()
      client.removeListener('stopped', onStopped)
      client.removeListener('terminated', onTerminated)
    }

    client.on('stopped', onStopped)
    client.on('terminated', onTerminated)

    await client.continue(threadId)
  }

  /**
   * Step into a specific target (when a line has multiple function calls)
   */
  async stepIntoTarget(targetId: number, sessionId?: string): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    const { session, client } = entry
    const threadId = session.currentThreadId ?? 1
    await client.stepIn(threadId, targetId)
  }

  /**
   * Get step-in targets for the current frame
   */
  async getStepInTargets(frameId: number, sessionId?: string): Promise<Array<{ id: number; label: string; line?: number; column?: number }>> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    const targets = await entry.client.stepInTargets(frameId)
    return targets.map(t => ({
      id: t.id,
      label: t.label,
      line: t.line,
      column: t.column
    }))
  }

  // ============ Breakpoint Management (delegated to BreakpointManager) ============

  async setBreakpoint(
    filePath: string,
    line: number,
    options?: { condition?: string; hitCondition?: string; logMessage?: string }
  ): Promise<BreakpointInfo> {
    return this.breakpointManager.setBreakpoint(filePath, line, options)
  }

  async removeBreakpoint(breakpointId: string): Promise<void> {
    return this.breakpointManager.removeBreakpoint(breakpointId)
  }

  async toggleBreakpoint(breakpointId: string): Promise<void> {
    return this.breakpointManager.toggleBreakpoint(breakpointId)
  }

  async toggleBreakpointAtLine(filePath: string, line: number): Promise<BreakpointInfo | null> {
    return this.breakpointManager.toggleBreakpointAtLine(filePath, line)
  }

  async editBreakpoint(
    breakpointId: string,
    options: { condition?: string; hitCondition?: string; logMessage?: string }
  ): Promise<BreakpointInfo | null> {
    return this.breakpointManager.editBreakpoint(breakpointId, options)
  }

  async setExceptionBreakpoints(
    filters: string[],
    filterOptions?: Array<{ filterId: string; condition?: string }>,
    sessionId?: string
  ): Promise<void> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return
    await entry.client.setExceptionBreakpoints(filters, filterOptions)
  }

  getExceptionFilters(sessionId?: string): Array<{ filter: string; label: string; description?: string; default?: boolean; supportsCondition?: boolean; conditionDescription?: string }> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry?.session.capabilities) return []
    return (entry.session.capabilities.exceptionBreakpointFilters || []).map(f => ({
      filter: f.filter,
      label: f.label,
      description: f.description,
      default: f.default,
      supportsCondition: f.supportsCondition,
      conditionDescription: f.conditionDescription
    }))
  }

  getAllBreakpoints(): BreakpointInfo[] {
    return this.breakpointManager.getAllBreakpoints()
  }

  getBreakpointsForFile(filePath: string): BreakpointInfo[] {
    return this.breakpointManager.getBreakpointsForFile(filePath)
  }

  // ============ Function Breakpoints ============

  async setFunctionBreakpoints(
    breakpoints: Array<{ name: string; condition?: string; hitCondition?: string }>,
    sessionId?: string
  ): Promise<Array<{ verified: boolean; message?: string }>> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    const result = await entry.client.setFunctionBreakpoints(breakpoints)
    return result.map(bp => ({ verified: bp.verified, message: bp.message }))
  }

  // ============ Debug Console ============

  async getCompletions(
    text: string,
    column: number,
    frameId?: number,
    sessionId?: string
  ): Promise<Array<{ label: string; text?: string; type?: string }>> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    const items = await entry.client.completions(text, column, frameId)
    return items.map(item => ({ label: item.label, text: item.text, type: item.type }))
  }

  async executeInConsole(command: string, sessionId?: string): Promise<EvaluateResult | null> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return null

    this.addConsoleMessage(entry.session.id, 'input', command)

    try {
      const result = await entry.client.evaluate(command, entry.session.currentFrameId, 'repl')
      this.addConsoleMessage(entry.session.id, 'output', result.result)
      return result
    } catch (error) {
      this.addConsoleMessage(entry.session.id, 'error', (error as Error).message)
      throw error
    }
  }

  // ============ Variables & Evaluation ============

  async getThreads(sessionId?: string): Promise<Thread[]> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    const threads = await entry.client.threads()
    entry.session.threads = threads
    return threads
  }

  async getStackTrace(threadId: number, sessionId?: string): Promise<StackFrame[]> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    const { stackFrames } = await entry.client.stackTrace(threadId)
    return stackFrames
  }

  async getScopes(frameId: number, sessionId?: string): Promise<Scope[]> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    return await entry.client.scopes(frameId)
  }

  async getVariables(variablesReference: number, sessionId?: string): Promise<Variable[]> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return []

    return await entry.client.variables(variablesReference)
  }

  async setVariable(
    variablesReference: number,
    name: string,
    value: string,
    sessionId?: string
  ): Promise<Variable | null> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return null

    return await entry.client.setVariable(variablesReference, name, value)
  }

  async evaluate(
    expression: string,
    frameId?: number,
    context?: 'watch' | 'repl' | 'hover',
    sessionId?: string
  ): Promise<EvaluateResult | null> {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return null

    const frame = frameId ?? entry.session.currentFrameId
    return await entry.client.evaluate(expression, frame, context)
  }

  selectFrame(frameId: number, sessionId?: string): void {
    const entry = this.getSessionEntry(sessionId)
    if (!entry) return

    entry.session.currentFrameId = frameId
    this.sendToRenderer('debug:frameSelected', { sessionId: entry.session.id, frameId })
  }

  // ============ Watch Expressions (delegated to WatchExpressionManager) ============

  addWatch(expression: string): WatchExpression {
    return this.watchManager.addWatch(expression)
  }

  removeWatch(watchId: string): void {
    this.watchManager.removeWatch(watchId)
  }

  async refreshWatch(watchId: string): Promise<void> {
    return this.watchManager.refreshWatch(watchId)
  }

  async refreshAllWatches(): Promise<void> {
    return this.watchManager.refreshAll()
  }

  getWatchExpressions(): WatchExpression[] {
    return this.watchManager.getWatchExpressions()
  }

  // ============ Data Breakpoints (delegated to DataBreakpointManager) ============

  async getDataBreakpointInfo(
    variablesReference: number,
    name: string,
    frameId?: number,
    sessionId?: string
  ): Promise<DataBreakpointInfoResult> {
    return this.dataBreakpointManager.getDataBreakpointInfo(variablesReference, name, frameId, sessionId)
  }

  async addDataBreakpoint(
    dataId: string,
    name: string,
    accessType?: DataBreakpointAccessType,
    sessionId?: string
  ): Promise<DataBreakpoint> {
    return this.dataBreakpointManager.addDataBreakpoint(dataId, name, accessType, sessionId)
  }

  async removeDataBreakpoint(id: string, sessionId?: string): Promise<void> {
    return this.dataBreakpointManager.removeDataBreakpoint(id, sessionId)
  }

  getDataBreakpoints(): DataBreakpoint[] {
    return this.dataBreakpointManager.getDataBreakpoints()
  }

  // ============ Launch Configuration (delegated to ConfigurationManager) ============

  async readLaunchConfig(workspaceFolder: string): Promise<{ config: LaunchConfigFile | null; source: 'logos' | 'vscode' | null }> {
    return this.configManager.readLaunchConfig(workspaceFolder)
  }

  async importFromVSCode(workspaceFolder: string): Promise<boolean> {
    return this.configManager.importFromVSCode(workspaceFolder)
  }

  async autoGenerateConfigurations(workspaceFolder: string): Promise<DebugConfig[]> {
    const detectedDebuggers = await this.detectDebuggers(workspaceFolder)
    return this.configManager.autoGenerateConfigurations(workspaceFolder, detectedDebuggers)
  }

  async writeLaunchConfig(workspaceFolder: string, config: LaunchConfigFile): Promise<void> {
    return this.configManager.writeLaunchConfig(workspaceFolder, config)
  }

  getDefaultLaunchConfig(type: string, workspaceFolder: string): { success: true; config: DebugConfig } {
    return this.configManager.getDefaultLaunchConfig(type, workspaceFolder)
  }

  // ============ Adapter Management ============

  async getAvailableAdapters(): Promise<AdapterInfo[]> {
    return getAdapterManager().getAvailableAdapters()
  }

  async getInstalledAdapters(): Promise<AdapterInfo[]> {
    return getAdapterManager().getInstalledAdapters()
  }

  async detectDebuggers(workspaceFolder: string): Promise<DetectedDebugger[]> {
    return getAdapterManager().detectDebuggers(workspaceFolder)
  }

  // ============ Private Methods ============

  private generateSessionId(): string {
    // Use cryptographically secure randomness for session identifiers
    const randomPart = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : crypto.randomBytes(16).toString('hex')
    return `session_${Date.now()}_${randomPart}`
  }

  private getSessionEntry(sessionId?: string) {
    const id = sessionId ?? this.activeSessionId
    return id ? this.sessions.get(id) : undefined
  }

  private async startDebugAdapter(config: DebugConfig, workspaceFolder: string): Promise<{ client: DAPClient; process?: ChildProcess }> {
    const adapterManager = getAdapterManager()
    const adapterType = config.type as AdapterType

    // Check for remote debugging configuration
    if ('remote' in config && config.remote) {
      const remoteConfig = config.remote as {
        connectionId: string
        remoteHost: string
        remotePort: number
        localRoot?: string
        remoteRoot?: string
      }

      const transport = adapterManager.createSSHTransport({
        connectionId: remoteConfig.connectionId,
        remoteHost: remoteConfig.remoteHost,
        remotePort: remoteConfig.remotePort,
        localRoot: remoteConfig.localRoot || workspaceFolder,
        remoteRoot: remoteConfig.remoteRoot
      })

      const client = new DAPClient(transport)
      await client.start()
      return { client }
    }

    // Try to create transport via AdapterManager
    try {
      const transport = await adapterManager.createTransport(adapterType, workspaceFolder, config as Record<string, unknown>)
      const client = new DAPClient(transport)
      await client.start()
      return { client }
    } catch (err) {
      // Fallback for Node.js and Chrome: use standalone js-debug DAP server
      if (config.type === 'node' || config.type === 'chrome') {
        const serverPath = await ensureJsDebugServer()
        const { port, serverProcess } = await launchJsDebugServer(serverPath)
        const transport = new SocketTransport({ host: '127.0.0.1', port })
        const client = new DAPClient(transport)
        await client.start()
        return { client, process: serverProcess }
      }
      throw err
    }
  }

  private setupClientEventHandlers(sessionId: string, client: DAPClient): void {
    const entry = this.sessions.get(sessionId)
    if (!entry) return

    client.on('stopped', async (event) => {
      const session = entry.session
      session.state = 'stopped' as SessionState
      session.currentThreadId = event.threadId

      // Get stack trace
      if (event.threadId) {
        const { stackFrames } = await client.stackTrace(event.threadId)
        if (stackFrames.length > 0) {
          session.currentFrameId = stackFrames[0].id
        }
        this.emit('stackTraceUpdated', sessionId, event.threadId, stackFrames)
      }

      // Refresh watches
      await this.watchManager.refreshAll()

      this.emit('stopped', sessionId, event.reason, event.threadId, event.allThreadsStopped)
      this.emit('sessionStateChanged', sessionId, session.state)
      this.sendToRenderer('debug:stopped', {
        sessionId,
        reason: event.reason,
        threadId: event.threadId,
        allThreadsStopped: event.allThreadsStopped
      })
    })

    client.on('continued', (event) => {
      entry.session.state = 'running' as SessionState
      this.emit('continued', sessionId, event.threadId, event.allThreadsContinued)
      this.emit('sessionStateChanged', sessionId, entry.session.state)
      this.sendToRenderer('debug:continued', {
        sessionId,
        threadId: event.threadId,
        allThreadsContinued: event.allThreadsContinued
      })
    })

    client.on('terminated', () => {
      entry.session.state = 'terminated' as SessionState
      this.emit('sessionTerminated', sessionId)
      this.emit('sessionStateChanged', sessionId, entry.session.state)
      this.sendToRenderer('debug:sessionTerminated', sessionId)
    })

    client.on('output', (event) => {
      this.emit('output', sessionId, event.category || 'console', event.output, event.source, event.line)
      this.addConsoleMessage(
        sessionId,
        event.category === 'stderr' ? 'error' : 'output',
        event.output,
        event.source?.path,
        event.line
      )
    })

    client.on('breakpoint', (event) => {
      const bp = event.breakpoint
      if (bp.source?.path && bp.line) {
        const existing = this.breakpointManager.findBreakpointByLine(bp.source.path, bp.line)
        if (existing) {
          existing.verified = bp.verified ?? false
          this.emit('breakpointValidated', existing)
          this.sendToRenderer('debug:breakpointValidated', existing)
        }
      }
    })

    client.on('thread', async (_event) => {
      const threads = await client.threads()
      entry.session.threads = threads
      this.emit('threadsUpdated', sessionId, threads)
      this.sendToRenderer('debug:threadsUpdated', { sessionId, threads })
    })

    client.on('exit', () => {
      this.stopSession(sessionId)
    })

    // Handle runInTerminal reverse request (e.g., when console is 'integratedTerminal')
    client.on('runInTerminal', async (
      args: { kind?: string; title?: string; cwd: string; args: string[]; env?: Record<string, string | null> },
      sendResponse: (response: { processId?: number; shellProcessId?: number }) => void
    ) => {
      try {
        const { createDebugTerminal } = await import('../terminalService')
        const terminalId = `debug-${sessionId}-${Date.now()}`

        const pid = createDebugTerminal(terminalId, {
          cwd: args.cwd,
          args: args.args,
          env: args.env,
          title: args.title || entry.session.name
        }, this.getMainWindow)

        sendResponse({ processId: pid })

        // Notify renderer to show the terminal
        this.sendToRenderer('debug:runInTerminal', {
          sessionId,
          terminalId,
          title: args.title || entry.session.name
        })
      } catch (err) {
        console.error('Failed to handle runInTerminal:', err)
        sendResponse({})
      }
    })
  }

  /**
   * Map user-facing debug type aliases to the internal identifiers js-debug expects.
   * VS Code's extension host normally performs this mapping before forwarding to the
   * adapter. Since Logos communicates with js-debug directly the mapping must happen here.
   */
  private remapJsDebugType(args: object): object {
    const JS_DEBUG_TYPES: Record<string, string> = { node: 'pwa-node', chrome: 'pwa-chrome' }
    const a = args as Record<string, unknown>
    const remapped = typeof a.type === 'string' ? JS_DEBUG_TYPES[a.type] : undefined
    return remapped ? { ...a, type: remapped } : a
  }

  /**
   * Wait for the adapter's 'initialized' event before proceeding with configuration.
   * The event may have already fired (e.g. for fast adapters), so we check the flag first.
   * A 10-second guard prevents hanging forever if the adapter never sends initialized.
   */
  private waitForInitialized(client: DAPClient): Promise<void> {
    return new Promise((resolve, reject) => {
      if (client.initialized) {
        resolve()
        return
      }
      const timeout = setTimeout(() => {
        client.removeListener('initialized', onInit)
        reject(new Error(`Debug adapter did not send initialized event within ${DebugService.INITIALIZED_TIMEOUT_MS / 1000} s`))
      }, DebugService.INITIALIZED_TIMEOUT_MS)
      const onInit = () => {
        clearTimeout(timeout)
        resolve()
      }
      client.once('initialized', onInit)
    })
  }

  private prepareLaunchArgs(config: LaunchConfig, workspaceFolder: string): object {
    return this.configManager.prepareLaunchArgs(config, workspaceFolder)
  }

  private prepareAttachArgs(config: AttachConfig, workspaceFolder: string): object {
    return this.configManager.prepareAttachArgs(config, workspaceFolder)
  }

  /**
   * Execute a preLaunchTask before starting the debug session.
   * Supports "npm: <script>" format and raw shell commands.
   */
  private async executePreLaunchTask(task: string, workspaceFolder: string): Promise<void> {
    const npmMatch = task.match(/^npm:\s*(.+)$/)
    const command = npmMatch ? `npm run ${npmMatch[1].trim()}` : task

    return new Promise<void>((resolve, reject) => {
      const proc = spawn(command, [], {
        cwd: workspaceFolder,
        shell: true,
        stdio: 'pipe'
      })

      let stderr = ''
      proc.stderr?.on('data', (data: Buffer) => {
        stderr += data.toString()
      })

      proc.stdout?.on('data', (data: Buffer) => {
        this.sendToRenderer('debug:taskProgress', { task, output: data.toString() })
      })

      const timeout = setTimeout(() => {
        proc.kill()
        reject(new Error(`preLaunchTask "${task}" timed out after 120 seconds`))
      }, 120_000)

      proc.on('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) {
          resolve()
        } else {
          reject(new Error(`preLaunchTask "${task}" failed with exit code ${code}: ${stderr}`))
        }
      })

      proc.on('error', (err) => {
        clearTimeout(timeout)
        reject(new Error(`preLaunchTask "${task}" failed: ${err.message}`))
      })
    })
  }

  private addConsoleMessage(sessionId: string, type: 'input' | 'output' | 'error' | 'warning' | 'info', message: string, source?: string, line?: number): void {
    const msg: DebugConsoleMessage = {
      type,
      message,
      timestamp: Date.now(),
      source,
      line
    }
    this.emit('consoleMessage', sessionId, msg)
    this.sendToRenderer('debug:consoleMessage', { sessionId, message: msg })
  }

  private sendToRenderer(channel: string, data: unknown): void {
    const mainWindow = this.getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, data)
    }
  }

  // ============ Cleanup ============

  /**
   * Cleanup all sessions
   */
  async cleanup(): Promise<void> {
    for (const sessionId of this.sessions.keys()) {
      await this.stopSession(sessionId)
    }
  }
}

// Singleton instance
let debugServiceInstance: DebugService | null = null

export function getDebugService(getMainWindow: () => BrowserWindow | null): DebugService {
  if (!debugServiceInstance) {
    debugServiceInstance = new DebugService(getMainWindow)
  }
  return debugServiceInstance
}

export async function cleanupDebugService(): Promise<void> {
  if (debugServiceInstance) {
    await debugServiceInstance.cleanup()
    debugServiceInstance = null
  }
}
