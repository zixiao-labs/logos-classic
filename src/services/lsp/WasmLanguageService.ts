/**
 * WASM Language Service
 * Bridges the logos-languageserver Web Worker with Monaco Editor providers.
 * Speaks JSON-RPC over postMessage using the worker.js protocol.
 */

/** LSP Position (0-based) */
interface LspPosition {
  line: number
  character: number
}

/** LSP Range (0-based) */
interface LspRange {
  start: LspPosition
  end: LspPosition
}

/** LSP CompletionItem */
interface LspCompletionItem {
  label: string
  kind?: number
  detail?: string
  documentation?: string | { kind: string; value: string }
  insertText?: string
  insertTextFormat?: number
  textEdit?: { range: LspRange; newText: string }
  sortText?: string
  filterText?: string
}

/** LSP Hover */
interface LspHover {
  contents: string | { kind: string; value: string } | Array<string | { language: string; value: string }>
  range?: LspRange
}

/** LSP Location */
interface LspLocation {
  uri: string
  range: LspRange
}

/** LSP DocumentSymbol */
interface LspDocumentSymbol {
  name: string
  kind: number
  range: LspRange
  selectionRange: LspRange
  children?: LspDocumentSymbol[]
}

/** LSP Diagnostic */
export interface LspDiagnostic {
  range: LspRange
  message: string
  severity?: number
  code?: number | string
  source?: string
}

type DiagnosticsCallback = (uri: string, diagnostics: LspDiagnostic[]) => void

/** Request timeout in milliseconds */
const REQUEST_TIMEOUT_MS = 15_000

export class WasmLanguageService {
  private worker: Worker | null = null
  private requestId = 0
  private pendingRequests = new Map<number, {
    resolve: (value: unknown) => void
    reject: (reason: unknown) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private ready = false
  private readyPromise: Promise<void> | null = null
  private diagnosticsCallback: DiagnosticsCallback | null = null
  private disposed = false
  private documentVersions = new Map<string, number>()

  /**
   * Initialize the WASM language service by spawning the worker
   */
  async initialize(): Promise<void> {
    if (this.ready || this.readyPromise) return this.readyPromise ?? Promise.resolve()
    if (this.disposed) return

    this.readyPromise = this._initialize()
    return this.readyPromise
  }

  private async _initialize(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      try {
        // Resolve worker URL relative to the current page base, works in both
        // Vite dev server (http://localhost:5173) and Electron production (file://)
        const workerUrl = new URL('wasm-lsp/worker.js', window.location.href).href
        this.worker = new Worker(workerUrl, { type: 'module' })

        const onMessage = (event: MessageEvent) => {
          const msg = event.data
          if (msg.type === 'ready') {
            this.ready = true
            console.log('[WasmLanguageService] WASM worker ready')
            resolve()
          } else if (msg.type === 'error') {
            console.error('[WasmLanguageService] Worker error:', msg.error)
            reject(new Error(msg.error))
          } else if (msg.type === 'lsp') {
            this.handleLspMessage(msg.data)
          }
        }

        this.worker.addEventListener('message', onMessage)
        this.worker.addEventListener('error', (err) => {
          console.error('[WasmLanguageService] Worker error event:', err)
          reject(new Error(`Worker failed to load from ${workerUrl}`))
        })

        // Send init message with base-relative wasm URL
        const wasmUrl = new URL('wasm-lsp/logos_ls_wasm.js', window.location.href).href
        this.worker.postMessage({
          type: 'init',
          wasmUrl
        })
      } catch (err) {
        reject(err)
      }
    })
  }

  private handleLspMessage(data: string): void {
    try {
      const message = JSON.parse(data)

      // Response to a request (has id)
      if ('id' in message && message.id !== null && this.pendingRequests.has(message.id)) {
        const pending = this.pendingRequests.get(message.id)!
        this.pendingRequests.delete(message.id)
        clearTimeout(pending.timer)
        if (message.error) {
          pending.reject(message.error)
        } else {
          pending.resolve(message.result)
        }
        return
      }

      // Notification (no id, has method)
      if ('method' in message) {
        this.handleNotification(message.method, message.params)
      }
    } catch (err) {
      console.error('[WasmLanguageService] Failed to parse LSP message:', err)
    }
  }

  private handleNotification(method: string, params: unknown): void {
    if (method === 'textDocument/publishDiagnostics') {
      const p = params as { uri: string; diagnostics: LspDiagnostic[] }
      if (this.diagnosticsCallback) {
        this.diagnosticsCallback(p.uri, p.diagnostics)
      }
    }
  }

  /**
   * Send a JSON-RPC request and wait for the response
   */
  private sendRequest(method: string, params: unknown): Promise<unknown> {
    if (!this.worker || !this.ready) {
      return Promise.reject(new Error('WASM language service not ready'))
    }

    const id = ++this.requestId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id)
        reject(new Error(`WASM LSP request timed out: ${method} (id=${id})`))
      }, REQUEST_TIMEOUT_MS)

      this.pendingRequests.set(id, { resolve, reject, timer })

      const message = JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params
      })

      this.worker!.postMessage({ type: 'lsp', data: message })
    })
  }

  /**
   * Send a JSON-RPC notification (no response expected)
   */
  private sendNotification(method: string, params: unknown): void {
    if (!this.worker || !this.ready) return

    const message = JSON.stringify({
      jsonrpc: '2.0',
      method,
      params
    })

    this.worker.postMessage({ type: 'lsp', data: message })
  }

  // === Document lifecycle ===

  openDocument(filePath: string, content: string, languageId: string): void {
    this.documentVersions.set(filePath, 1)
    this.sendNotification('textDocument/didOpen', {
      textDocument: {
        uri: `file://${filePath}`,
        languageId,
        version: 1,
        text: content
      }
    })
  }

  updateDocument(filePath: string, content: string): void {
    const version = (this.documentVersions.get(filePath) ?? 0) + 1
    this.documentVersions.set(filePath, version)
    this.sendNotification('textDocument/didChange', {
      textDocument: {
        uri: `file://${filePath}`,
        version
      },
      contentChanges: [{ text: content }]
    })
  }

  closeDocument(filePath: string): void {
    this.documentVersions.delete(filePath)
    this.sendNotification('textDocument/didClose', {
      textDocument: {
        uri: `file://${filePath}`
      }
    })
  }

  // === LSP feature methods ===

  async getCompletions(
    filePath: string,
    line: number,
    character: number
  ): Promise<LspCompletionItem[]> {
    try {
      const result = await this.sendRequest('textDocument/completion', {
        textDocument: { uri: `file://${filePath}` },
        position: { line, character }
      }) as { items?: LspCompletionItem[] } | LspCompletionItem[] | null

      if (!result) return []
      if (Array.isArray(result)) return result
      return result.items ?? []
    } catch {
      return []
    }
  }

  async getHover(
    filePath: string,
    line: number,
    character: number
  ): Promise<LspHover | null> {
    try {
      return await this.sendRequest('textDocument/hover', {
        textDocument: { uri: `file://${filePath}` },
        position: { line, character }
      }) as LspHover | null
    } catch {
      return null
    }
  }

  async getDefinition(
    filePath: string,
    line: number,
    character: number
  ): Promise<LspLocation | LspLocation[] | null> {
    try {
      return await this.sendRequest('textDocument/definition', {
        textDocument: { uri: `file://${filePath}` },
        position: { line, character }
      }) as LspLocation | LspLocation[] | null
    } catch {
      return null
    }
  }

  async getReferences(
    filePath: string,
    line: number,
    character: number,
    includeDeclaration = true
  ): Promise<LspLocation[]> {
    try {
      const result = await this.sendRequest('textDocument/references', {
        textDocument: { uri: `file://${filePath}` },
        position: { line, character },
        context: { includeDeclaration }
      }) as LspLocation[] | null

      return result ?? []
    } catch {
      return []
    }
  }

  async getDocumentSymbols(
    filePath: string
  ): Promise<LspDocumentSymbol[]> {
    try {
      const result = await this.sendRequest('textDocument/documentSymbol', {
        textDocument: { uri: `file://${filePath}` }
      }) as LspDocumentSymbol[] | null

      return result ?? []
    } catch {
      return []
    }
  }

  // === Diagnostics ===

  onDiagnostics(callback: DiagnosticsCallback): void {
    this.diagnosticsCallback = callback
  }

  // === Lifecycle ===

  isReady(): boolean {
    return this.ready
  }

  dispose(): void {
    this.disposed = true
    this.ready = false
    this.diagnosticsCallback = null
    this.documentVersions.clear()

    // Reject all pending requests
    for (const [, pending] of this.pendingRequests) {
      clearTimeout(pending.timer)
      pending.reject(new Error('WasmLanguageService disposed'))
    }
    this.pendingRequests.clear()

    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
  }
}

// Singleton
let instance: WasmLanguageService | null = null

export function getWasmLanguageService(): WasmLanguageService {
  if (!instance) {
    instance = new WasmLanguageService()
  }
  return instance
}

export function destroyWasmLanguageService(): void {
  if (instance) {
    instance.dispose()
    instance = null
  }
}
