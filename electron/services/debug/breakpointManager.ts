/**
 * Breakpoint Manager - Owns all breakpoint state and sync logic
 * Handles line, conditional, logpoint, function, and exception breakpoints
 */
import type { BreakpointInfo, BreakpointType, Source, SourceBreakpoint } from './types'
import type { DAPClient } from './DAPClient'

interface ISessionClient {
  client: DAPClient
}

export class BreakpointManager {
  private breakpoints: Map<string, BreakpointInfo[]> = new Map()
  private nextBreakpointId = 1

  constructor(
    private readonly sendToRenderer: (channel: string, data: unknown) => void,
    private readonly emitEvent: (event: string, ...args: unknown[]) => void,
    private readonly getSessionClient: (sessionId?: string) => ISessionClient | undefined
  ) {}

  async setBreakpoint(
    filePath: string,
    line: number,
    options?: { condition?: string; hitCondition?: string; logMessage?: string }
  ): Promise<BreakpointInfo> {
    const bp: BreakpointInfo = {
      id: `bp_${this.nextBreakpointId++}`,
      verified: false,
      source: { path: filePath },
      line,
      enabled: true,
      condition: options?.condition,
      hitCondition: options?.hitCondition,
      logMessage: options?.logMessage,
      type: options?.logMessage ? 'logpoint' as BreakpointType :
            options?.condition ? 'conditional' as BreakpointType :
            'line' as BreakpointType
    }

    const fileBreakpoints = this.breakpoints.get(filePath) || []
    fileBreakpoints.push(bp)
    this.breakpoints.set(filePath, fileBreakpoints)

    await this.syncToAdapterForFile(filePath)
    this.emitEvent('breakpointChanged', bp)
    this.sendToRenderer('debug:breakpointChanged', bp)
    return bp
  }

  async removeBreakpoint(breakpointId: string): Promise<void> {
    for (const [filePath, breakpoints] of this.breakpoints.entries()) {
      const index = breakpoints.findIndex(bp => bp.id === breakpointId)
      if (index !== -1) {
        breakpoints.splice(index, 1)
        if (breakpoints.length === 0) {
          this.breakpoints.delete(filePath)
        }
        await this.syncToAdapterForFile(filePath)
        this.sendToRenderer('debug:breakpointRemoved', breakpointId)
        return
      }
    }
  }

  async toggleBreakpoint(breakpointId: string): Promise<void> {
    for (const [filePath, breakpoints] of this.breakpoints.entries()) {
      const bp = breakpoints.find(b => b.id === breakpointId)
      if (bp) {
        bp.enabled = !bp.enabled
        await this.syncToAdapterForFile(filePath)
        this.emitEvent('breakpointChanged', bp)
        this.sendToRenderer('debug:breakpointChanged', bp)
        return
      }
    }
  }

  async toggleBreakpointAtLine(filePath: string, line: number): Promise<BreakpointInfo | null> {
    const existing = (this.breakpoints.get(filePath) || []).find(bp => bp.line === line)
    if (existing) {
      await this.removeBreakpoint(existing.id)
      return null
    }
    return await this.setBreakpoint(filePath, line)
  }

  async editBreakpoint(
    breakpointId: string,
    options: { condition?: string; hitCondition?: string; logMessage?: string }
  ): Promise<BreakpointInfo | null> {
    for (const [filePath, breakpoints] of this.breakpoints.entries()) {
      const bp = breakpoints.find(b => b.id === breakpointId)
      if (bp) {
        bp.condition = options.condition
        bp.hitCondition = options.hitCondition
        bp.logMessage = options.logMessage
        bp.type = options.logMessage ? 'logpoint' as BreakpointType :
                  options.condition ? 'conditional' as BreakpointType :
                  'line' as BreakpointType
        await this.syncToAdapterForFile(filePath)
        this.emitEvent('breakpointChanged', bp)
        this.sendToRenderer('debug:breakpointChanged', bp)
        return bp
      }
    }
    return null
  }

  getAllBreakpoints(): BreakpointInfo[] {
    const all: BreakpointInfo[] = []
    for (const bps of this.breakpoints.values()) {
      all.push(...bps)
    }
    return all
  }

  getBreakpointsForFile(filePath: string): BreakpointInfo[] {
    return this.breakpoints.get(filePath) || []
  }

  /**
   * Find a breakpoint by file path and line number (used for adapter verification events).
   */
  findBreakpointByLine(filePath: string, line: number): BreakpointInfo | undefined {
    return this.breakpoints.get(filePath)?.find(b => b.line === line)
  }

  /**
   * Sync all breakpoints to the adapter for a new session.
   */
  async syncAllToAdapter(sessionId?: string): Promise<void> {
    for (const filePath of this.breakpoints.keys()) {
      await this.syncToAdapterForFile(filePath, sessionId)
    }
  }

  private async syncToAdapterForFile(filePath: string, sessionId?: string): Promise<void> {
    const entry = this.getSessionClient(sessionId)
    if (!entry) return

    const breakpoints = this.breakpoints.get(filePath) || []
    const enabledBps = breakpoints.filter(bp => bp.enabled)
    const source: Source = { path: filePath }
    const sourceBps: SourceBreakpoint[] = enabledBps.map(bp => ({
      line: bp.line,
      column: bp.column,
      condition: bp.condition,
      hitCondition: bp.hitCondition,
      logMessage: bp.logMessage
    }))

    try {
      const verifiedBps = await entry.client.setBreakpoints(source, sourceBps)
      for (let i = 0; i < enabledBps.length; i++) {
        if (verifiedBps[i]) {
          enabledBps[i].verified = verifiedBps[i].verified ?? false
          if (verifiedBps[i].line) {
            enabledBps[i].line = verifiedBps[i].line!
          }
        }
      }
    } catch (error) {
      console.error('Failed to sync breakpoints:', error)
    }
  }
}
