/**
 * Data Breakpoint Manager - Owns data breakpoint (watchpoint) state and sync logic
 */
import type { DataBreakpoint, DataBreakpointAccessType, DataBreakpointInfoResult } from './types'
import type { DAPClient } from './DAPClient'

interface ISessionClient {
  client: DAPClient
}

export class DataBreakpointManager {
  private dataBreakpoints: DataBreakpoint[] = []
  private nextId = 1

  constructor(
    private readonly sendToRenderer: (channel: string, data: unknown) => void,
    private readonly getSessionClient: (sessionId?: string) => ISessionClient | undefined
  ) {}

  async getDataBreakpointInfo(
    variablesReference: number,
    name: string,
    frameId?: number,
    sessionId?: string
  ): Promise<DataBreakpointInfoResult> {
    const entry = this.getSessionClient(sessionId)
    if (!entry) {
      return { dataId: null, description: '没有活动的调试会话' }
    }
    return entry.client.dataBreakpointInfo(variablesReference, name, frameId)
  }

  async addDataBreakpoint(
    dataId: string,
    name: string,
    accessType?: DataBreakpointAccessType,
    sessionId?: string
  ): Promise<DataBreakpoint> {
    const bp: DataBreakpoint = {
      id: `dbp_${this.nextId++}`,
      dataId,
      name,
      accessType,
      enabled: true,
      verified: false
    }
    this.dataBreakpoints.push(bp)

    const entry = this.getSessionClient(sessionId)
    if (entry) {
      try {
        const results = await entry.client.setDataBreakpoints(
          this.dataBreakpoints
            .filter(b => b.enabled)
            .map(b => ({
              dataId: b.dataId,
              accessType: b.accessType,
              condition: b.condition,
              hitCondition: b.hitCondition
            }))
        )
        results.forEach((r, i) => {
          if (this.dataBreakpoints[i]) {
            this.dataBreakpoints[i].verified = r.verified
          }
        })
        bp.verified = results[this.dataBreakpoints.indexOf(bp)]?.verified ?? false
      } catch {
        // Adapter may not support data breakpoints; bp is stored but unverified
      }
    }

    this.sendToRenderer('debug:dataBreakpointAdded', bp)
    return bp
  }

  async removeDataBreakpoint(id: string, sessionId?: string): Promise<void> {
    const index = this.dataBreakpoints.findIndex(b => b.id === id)
    if (index === -1) return

    this.dataBreakpoints.splice(index, 1)

    const entry = this.getSessionClient(sessionId)
    if (entry) {
      try {
        await entry.client.setDataBreakpoints(
          this.dataBreakpoints
            .filter(b => b.enabled)
            .map(b => ({
              dataId: b.dataId,
              accessType: b.accessType,
              condition: b.condition,
              hitCondition: b.hitCondition
            }))
        )
      } catch {
        // Adapter may not support data breakpoints
      }
    }

    this.sendToRenderer('debug:dataBreakpointRemoved', id)
  }

  getDataBreakpoints(): DataBreakpoint[] {
    return [...this.dataBreakpoints]
  }
}
