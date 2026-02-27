/**
 * Watch Expression Manager - Owns watch expression state and refresh logic
 */
import type { WatchExpression, EvaluateResult } from './types'

export class WatchExpressionManager {
  private watchExpressions: WatchExpression[] = []
  private nextWatchId = 1

  constructor(
    private readonly sendToRenderer: (channel: string, data: unknown) => void,
    private readonly evaluateExpression: (
      expression: string,
      frameId?: number,
      context?: 'watch' | 'repl' | 'hover'
    ) => Promise<EvaluateResult | null>
  ) {}

  addWatch(expression: string): WatchExpression {
    const watch: WatchExpression = {
      id: `watch_${this.nextWatchId++}`,
      expression
    }
    this.watchExpressions.push(watch)
    this.refreshWatch(watch.id)
    this.sendToRenderer('debug:watchAdded', watch)
    return watch
  }

  removeWatch(watchId: string): void {
    const index = this.watchExpressions.findIndex(w => w.id === watchId)
    if (index !== -1) {
      this.watchExpressions.splice(index, 1)
      this.sendToRenderer('debug:watchRemoved', watchId)
    }
  }

  async refreshWatch(watchId: string): Promise<void> {
    const watch = this.watchExpressions.find(w => w.id === watchId)
    if (!watch) return

    try {
      const result = await this.evaluateExpression(watch.expression, undefined, 'watch')
      watch.result = result || undefined
      watch.error = undefined
    } catch (error) {
      watch.result = undefined
      watch.error = (error as Error).message
    }

    this.sendToRenderer('debug:watchUpdated', watch)
  }

  async refreshAll(): Promise<void> {
    for (const watch of this.watchExpressions) {
      await this.refreshWatch(watch.id)
    }
  }

  getWatchExpressions(): WatchExpression[] {
    return [...this.watchExpressions]
  }
}
