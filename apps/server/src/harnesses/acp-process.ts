import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'
import { agentEnv, inheritedEnv, withServerNode } from '../agents/agent-env.js'
import { PROCESS_TAG, processesTagged, stopProcesses } from '../lib/processes.js'
import { VERSION } from '../lib/version.js'
import type { Launch } from './catalog.js'

export interface AcpHandlers {
  update?(notification: acp.SessionNotification): void
  permission?(request: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse>
  elicitation?(request: acp.CreateElicitationRequest): Promise<acp.CreateElicitationResponse>
}

/** ACP server of a harness, started as a child process and spoken to over stdio. */
export class AcpProcess {
  readonly #proc: ChildProcess
  readonly #conn: acp.ClientConnection
  /** Marks the harness and every process it starts (`PROCESS_TAG`), to stop them all at the end. */
  readonly #tag = `acp-${randomUUID()}`
  #stderr = ''
  info?: acp.InitializeResponse
  /** Rejected when the process stops: to race against every request. */
  readonly exited: Promise<never>

  constructor(launch: Launch, cwd: string, handlers: AcpHandlers = {}) {
    const [command, ...args] = withServerNode([launch.command, ...launch.args])
    this.#proc = spawn(command, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...inheritedEnv(), ...agentEnv(), ...launch.env, [PROCESS_TAG]: this.#tag },
    })
    // The last error lines explain a harness that stops.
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

  /** Request to the harness, which also fails if its process stops in the meantime. */
  request<T>(promise: Promise<T>): Promise<T> {
    return Promise.race([promise, this.exited])
  }

  async initialize(elicitation: boolean): Promise<acp.InitializeResponse> {
    this.info = await this.request(
      this.agent.request('initialize', {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: elicitation ? { elicitation: { form: {} } } : {},
        clientInfo: { name: 'kanbrigade', version: VERSION },
      }),
    )
    return this.info
  }

  stderrTail(lines = 5): string {
    return this.#stderr.trim().split('\n').slice(-lines).join('\n')
  }

  /** Stops the harness and what it started: a dev server it left would outlive the run. */
  close() {
    this.#conn.close()
    void stopProcesses(() => processesTagged(this.#tag)).catch(() => undefined)
    if (this.#proc.exitCode === null) {
      this.#proc.kill('SIGTERM')
      setTimeout(() => this.#proc.exitCode === null && this.#proc.kill('SIGKILL'), 5000).unref()
    }
  }
}

/** ACP "authentication required" error (code -32000) or a harness's equivalent. */
export function isAuthError(error: unknown): boolean {
  const e = error as { code?: number; message?: string }
  return e?.code === -32000 || /auth|login|log in|credential|api key/i.test(e?.message ?? '')
}
