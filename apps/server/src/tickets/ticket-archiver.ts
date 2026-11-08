import type { Ticket } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { ProjectService } from '../projects/project-service.js'
import type { TicketService } from './ticket-service.js'

const DAY_MS = 24 * 60 * 60_000
const SWEEP_INTERVAL_MS = 60 * 60_000

/** When the ticket reached Done; tickets done before `doneAt` existed fall back on their update. */
export function doneSince(ticket: Pick<Ticket, 'doneAt' | 'updatedAt'>): number {
  return Date.parse(ticket.doneAt ?? ticket.updatedAt)
}

/** Archives the tickets in Done for longer than their project's `archiveAfterDays`. */
export class TicketArchiver {
  #timer?: NodeJS.Timeout
  #sweeping?: Promise<void>

  constructor(
    private readonly projects: Pick<ProjectService, 'list'>,
    private readonly tickets: Pick<TicketService, 'list' | 'archive'>,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Sweeps now, then every hour. */
  start() {
    void this.sweep()
    this.#timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS).unref()
  }

  async stop() {
    clearInterval(this.#timer)
    await this.#sweeping
  }

  sweep(now = Date.now()): Promise<void> {
    this.#sweeping ??= this.#sweep(now).finally(() => (this.#sweeping = undefined))
    return this.#sweeping
  }

  async #sweep(now: number) {
    for (const project of this.projects.list()) {
      if (project.status !== 'ready' || !project.archiveAfterDays) continue
      try {
        const due = (await this.tickets.list(project.id)).filter(
          (t) =>
            t.status === project.workflow.done &&
            !t.archivedAt &&
            now - doneSince(t) >= project.archiveAfterDays * DAY_MS,
        )
        for (const ticket of due) await this.tickets.archive(project.id, ticket.id)
        if (due.length) {
          this.log.info({ project: project.id, count: due.length }, 'done tickets archived')
        }
      } catch (error) {
        this.log.error({ err: error, project: project.id }, 'archiving failed')
      }
    }
  }
}
