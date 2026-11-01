import type { HarnessStatus } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { conflict } from '../lib/http-error.js'

/** State of a tool installed on demand, as the harnesses, forge CLIs and dev tools report it. */
export interface InstallState {
  status: HarnessStatus
  /** Installed version, by Kanbrigade or on the server. */
  version?: string
  /** Already on the server, outside Kanbrigade: nothing to install. */
  system: boolean
  /** Failure of the last installation. */
  error?: string
}

/**
 * State machine shared by every tool installed on demand: one background installation per tool,
 * the error of the last one, the version Kanbrigade installed or the one found on the server, and
 * an update published on every change.
 */
export class InstallTracker<
  Id extends string,
  Installed extends { version: string } = { version: string },
> {
  readonly #jobs = new Map<Id, Promise<void>>()
  readonly #errors = new Map<Id, string>()
  readonly #installed = new Map<Id, Installed>()
  readonly #system = new Map<Id, string>()

  /** `label` names the kind of tool in the logs (`harness`, `forge CLI`…). */
  constructor(
    private readonly label: string,
    private readonly log: FastifyBaseLogger,
    private readonly publish: (id: Id) => void,
  ) {}

  state(id: Id): InstallState {
    const installed = this.#installed.get(id)
    const system = installed ? undefined : this.#system.get(id)
    const error = this.#errors.get(id)
    return {
      status: this.#jobs.has(id)
        ? 'installing'
        : installed || system
          ? 'ready'
          : error
            ? 'error'
            : 'absent',
      version: installed?.version || system,
      system: Boolean(system),
      error,
    }
  }

  /** What Kanbrigade installed, kept during an update. */
  installed(id: Id): Installed | undefined {
    return this.#installed.get(id)
  }

  /** Found on the server, outside Kanbrigade. */
  hasSystem(id: Id): boolean {
    return this.#system.has(id)
  }

  /** Installation found at startup. */
  setInstalled(id: Id, installed: Installed) {
    this.#installed.set(id, installed)
  }

  /** Version found on the server at startup. */
  setSystem(id: Id, version: string) {
    this.#system.set(id, version)
  }

  /** Runs `job` in the background unless an installation is already running; its result becomes the installed tool. */
  start(id: Id, job: () => Promise<Installed>) {
    if (this.#jobs.has(id)) return
    this.#errors.delete(id)
    const run = job()
      .then(
        (installed) => {
          this.#installed.set(id, installed)
          this.log.info({ tool: id, version: installed.version }, `${this.label} installed`)
        },
        (error: unknown) => {
          this.#errors.set(id, (error as Error).message)
          this.log.error({ err: error, tool: id }, `${this.label} installation failed`)
        },
      )
      .finally(() => {
        this.#jobs.delete(id)
        this.publish(id)
      })
    this.#jobs.set(id, run)
    this.publish(id)
  }

  /** Resolves when the running installation, if any, ends. */
  async wait(id: Id): Promise<void> {
    await this.#jobs.get(id)
  }

  /** Throws a conflict while an installation runs: removing the tool has to wait. */
  assertIdle(id: Id) {
    if (this.#jobs.has(id)) throw conflict('Installation en cours')
  }

  /** Forgets what Kanbrigade installed, once removed from the disk. */
  uninstalled(id: Id) {
    this.#installed.delete(id)
    this.#errors.delete(id)
    this.publish(id)
  }
}
