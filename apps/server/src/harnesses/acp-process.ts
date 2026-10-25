import { spawn, type ChildProcess } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'
import { agentEnv, withServerNode } from '../agents/agent-env.js'
import type { Launch } from './catalog.js'

export interface AcpHandlers {
  update?(notification: acp.SessionNotification): void
  permission?(request: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse>
  elicitation?(request: acp.CreateElicitationRequest): Promise<acp.CreateElicitationResponse>
}

/** Serveur ACP d'un harnais, lancé comme processus enfant et parlé sur stdio. */
export class AcpProcess {
  readonly #proc: ChildProcess
  readonly #conn: acp.ClientConnection
  #stderr = ''
  info?: acp.InitializeResponse
  /** Rejetée quand le processus s'arrête : à mettre en course avec chaque requête. */
  readonly exited: Promise<never>

  constructor(launch: Launch, cwd: string, handlers: AcpHandlers = {}) {
    const [command, ...args] = withServerNode([launch.command, ...launch.args])
    this.#proc = spawn(command, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...agentEnv(), ...launch.env },
    })
    // Les dernières lignes d'erreur expliquent un harnais qui s'arrête.
    this.#proc.stderr!.on('data', (chunk: Buffer) => {
      this.#stderr = (this.#stderr + chunk.toString()).slice(-4000)
    })
    this.exited = new Promise<never>((_, reject) => {
      this.#proc.once('error', reject)
      this.#proc.once('exit', (code, signal) =>
        reject(
          new Error(`Le harnais s’est arrêté (${signal ?? `code ${code}`}) ${this.stderrTail()}`),
        ),
      )
    })
    this.exited.catch(() => undefined)

    const app = acp
      .client({ name: 'kanbrigade' })
      .onNotification('session/update', ({ params }) => handlers.update?.(params))
      .onRequest('session/request_permission', async ({ params }) =>
        handlers.permission
          ? handlers.permission(params)
          : { outcome: { outcome: 'cancelled' as const } },
      )
      .onRequest('elicitation/create', async ({ params }) =>
        handlers.elicitation ? handlers.elicitation(params) : { action: 'decline' as const },
      )
    this.#conn = app.connect(
      acp.ndJsonStream(
        Writable.toWeb(this.#proc.stdin!) as WritableStream<Uint8Array>,
        Readable.toWeb(this.#proc.stdout!) as ReadableStream<Uint8Array>,
      ),
    )
  }

  get agent() {
    return this.#conn.agent
  }

  /** Requête au harnais, qui échoue aussi si son processus s'arrête entre-temps. */
  request<T>(promise: Promise<T>): Promise<T> {
    return Promise.race([promise, this.exited])
  }

  async initialize(elicitation: boolean): Promise<acp.InitializeResponse> {
    this.info = await this.request(
      this.agent.request('initialize', {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: elicitation ? { elicitation: { form: {} } } : {},
        clientInfo: { name: 'kanbrigade', version: '0.0.0' },
      }),
    )
    return this.info
  }

  stderrTail(lines = 5): string {
    return this.#stderr.trim().split('\n').slice(-lines).join('\n')
  }

  close() {
    this.#conn.close()
    if (this.#proc.exitCode === null) {
      this.#proc.kill('SIGTERM')
      setTimeout(() => this.#proc.exitCode === null && this.#proc.kill('SIGKILL'), 5000).unref()
    }
  }
}

/** Erreur ACP « authentification requise » (code -32000) ou équivalent d'un harnais. */
export function isAuthError(error: unknown): boolean {
  const e = error as { code?: number; message?: string }
  return e?.code === -32000 || /auth|login|log in|credential|api key/i.test(e?.message ?? '')
}
