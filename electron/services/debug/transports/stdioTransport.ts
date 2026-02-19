/**
 * Stdio Transport - Communicates with debug adapters via child process stdio
 */
import { ChildProcess, spawn } from 'child_process'
import { DebugProtocol } from '@vscode/debugprotocol'
import { BaseTransport, StdioTransportOptions } from './types'

export class StdioTransport extends BaseTransport {
  private process: ChildProcess | null = null

  constructor(private options: StdioTransportOptions) {
    super()
  }

  async connect(): Promise<void> {
    if (this._state === 'connected') return

    this._state = 'connecting'

    return new Promise((resolve, reject) => {
      this.process = spawn(this.options.adapterPath, this.options.adapterArgs || [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: this.options.cwd,
        env: this.options.env
      })

      this.process.stdout?.on('data', (data: Buffer) => {
        this.handleData(data)
      })

      this.process.stderr?.on('data', (data: Buffer) => {
        const text = data.toString().trim()
        // Node.js inspector writes informational messages to stderr; these are not errors
        if (/^Debugger (listening|attached)|^For help, see:|^Waiting for the debugger to disconnect/.test(text)) {
          console.log('[DAP Adapter]:', text)
        } else if (text) {
          console.error('[DAP Adapter Error]:', text)
        }
      })

      // `settled` prevents double-resolve/reject when both the exit event and
      // the startup timeout fire in quick succession.
      let settled = false

      this.process.on('error', (err) => {
        this._state = 'error'
        this.emitError(err)
        if (!settled) {
          settled = true
          reject(err)
        }
      })

      this.process.on('exit', (code, signal) => {
        this._state = 'disconnected'
        if (!settled) {
          // Process exited before the startup window closed — the adapter never
          // became ready. Reject so callers get a clear error instead of a
          // connected transport backed by a dead process.
          settled = true
          reject(new Error(
            `Debug adapter exited before becoming ready (code=${code}, signal=${signal})`
          ))
        } else {
          this.emitClose(code ?? undefined, signal ?? undefined)
        }
      })

      // Give the adapter a moment to start; if it hasn't crashed by then,
      // consider it ready for the DAP initialize handshake.
      setTimeout(() => {
        if (!settled) {
          settled = true
          this._state = 'connected'
          resolve()
        }
      }, 100)
    })
  }

  disconnect(): void {
    if (this.process) {
      this.process.kill()
      this.process = null
    }
    this.reset()
  }

  send(message: DebugProtocol.ProtocolMessage): void {
    if (!this.process?.stdin) {
      throw new Error('Transport not connected')
    }
    this.process.stdin.write(this.encodeMessage(message))
  }
}
