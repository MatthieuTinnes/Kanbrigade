import { EventEmitter } from 'node:events'
import type { Readable, Writable } from 'node:stream'

export interface CdpEvent {
  method: string
  params: Record<string, unknown>
  sessionId?: string
}

interface Pending {
  method: string
  resolve: (result: unknown) => void
  reject: (error: Error) => void
}

/**
 * Chrome DevTools Protocol over `--remote-debugging-pipe`: one JSON message per NUL-terminated
 * line, Chrome reading on fd 3 and writing on fd 4. No TCP port, so the agents cannot drive the
 * browser. Emits `event` for every event, and `close` when the pipe closes.
 */
export class CdpConnection extends EventEmitter<{ event: [CdpEvent]; close: [] }> {
  #nextId = 1
  readonly #pending = new Map<number, Pending>()
  #buffer = ''
  #closed = false

  constructor(
    private readonly input: Writable,
    output: Readable,
  ) {
    super()
    output.setEncoding('utf8')
    output.on('data', (chunk: string) => this.#receive(chunk))
    output.on('close', () => this.#close())
    output.on('error', () => this.#close())
    input.on('error', () => this.#close())
  }

  get closed(): boolean {
    return this.#closed
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: object = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.#closed) return Promise.reject(new Error('Navigateur fermé'))
    const id = this.#nextId++
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { method, resolve: resolve as (result: unknown) => void, reject })
      this.input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
    })
  }

  /** Commands and events of one target, attached with `Target.attachToTarget` (`flatten`). */
  session(sessionId: string): CdpSession {
    return new CdpSession(this, sessionId)
  }

  #receive(chunk: string) {
    this.#buffer += chunk
    let end: number
    while ((end = this.#buffer.indexOf('\0')) >= 0) {
      const raw = this.#buffer.slice(0, end)
      this.#buffer = this.#buffer.slice(end + 1)
      const message = JSON.parse(raw) as {
        id?: number
        result?: unknown
        error?: { message: string }
        method?: string
        params?: Record<string, unknown>
        sessionId?: string
      }
      if (message.id !== undefined) {
        const pending = this.#pending.get(message.id)
        if (!pending) continue
        this.#pending.delete(message.id)
        if (message.error) pending.reject(new Error(`${pending.method} : ${message.error.message}`))
        else pending.resolve(message.result ?? {})
      } else if (message.method) {
        this.emit('event', {
          method: message.method,
          params: message.params ?? {},
          sessionId: message.sessionId,
        })
      }
    }
  }

  #close() {
    if (this.#closed) return
    this.#closed = true
    for (const pending of this.#pending.values()) {
      pending.reject(new Error(`${pending.method} : navigateur fermé`))
    }
    this.#pending.clear()
    this.emit('close')
  }
}

export class CdpSession {
  constructor(
    private readonly connection: CdpConnection,
    readonly id: string,
  ) {}

  send<T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> {
    return this.connection.send<T>(method, params, this.id)
  }

  /** Listens to the session's events; returns the function that stops listening. */
  on(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    const handler = (event: CdpEvent) => {
      if (event.sessionId === this.id) listener(event.method, event.params)
    }
    this.connection.on('event', handler)
    return () => this.connection.off('event', handler)
  }
}
