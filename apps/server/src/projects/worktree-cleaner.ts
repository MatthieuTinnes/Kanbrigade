import { ACTIVE_RUN_STATUSES, type Ticket, type TicketId } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { EventBus } from '../events/event-bus.js'
import type { PreviewService } from '../previews/preview-service.js'
import type { RunService } from '../runs/run-service.js'
import { doneSince } from '../tickets/ticket-archiver.js'
import type { TicketService } from '../tickets/ticket-service.js'
import type { ProjectService } from './project-service.js'
import type { Workspaces } from './workspaces.js'

/**
 * Time a ticket stays in Done before its worktree goes (a ticket moved back keeps it); an archived
 * ticket does not wait.
 */
export const DONE_GRACE_MS = 60 * 60_000
const SWEEP_INTERVAL_MS = 60 * 60_000

/**
 * Frees the disk of the worktrees, and of the previews' state folders (Python virtualenvs),
 * nobody uses anymore:
 * - a deleted ticket: its runs and preview are stopped, its worktree, local branch and preview
 *   state removed;
 * - a ticket archived, or in Done for `graceMs`, with no agent nor preview running: its
 *   worktree is removed if it has no uncommitted changes, then its preview state. The local
 *   branch stays, so moving the ticket back recreates the worktree with its commits;
 * - a worktree or preview state whose ticket no longer exists (deleted before this cleanup
 *   existed): like a deleted ticket.
 */
export class WorktreeCleaner {
  #timer?: NodeJS.Timeout
  /** One cleanup at a time: a deletion and a sweep never remove the same folder together. */
  #queue: Promise<unknown> = Promise.resolve()
  /** Dirty worktrees already reported, so that every sweep does not log them again. */
  readonly #reported = new Set<string>()

  constructor(
    private readonly projects: Pick<ProjectService, 'list'>,
    private readonly tickets: Pick<TicketService, 'list'>,
    private readonly runs: Pick<RunService, 'list' | 'stopTicket'>,
    private readonly workspaces: Pick<Workspaces, 'ticketWorktrees' | 'removeWorktree'>,
    private readonly previews: Pick<PreviewService, 'get' | 'stateTickets' | 'removeState'>,
    events: EventBus,
    private readonly log: FastifyBaseLogger,
    private readonly graceMs = DONE_GRACE_MS,
  ) {
    events.subscribe((event) => {
      if (event.type === 'ticket.deleted') {
        void this.#serial(() => this.#removeDeleted(event.projectId, event.ticketId))
      }
    })
  }

  /** Sweeps now, then every hour. */
  start() {
    void this.sweep()
    this.#timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS).unref()
  }

  async stop() {
    clearInterval(this.#timer)
    await this.#queue
  }

  sweep(now = Date.now()): Promise<void> {
    return this.#serial(async () => {
      for (const project of this.projects.list()) {
        if (project.status !== 'ready') continue
        try {
          await this.#sweepProject(project.id, now)
        } catch (error) {
          this.log.error({ err: error, project: project.id }, 'worktree cleanup failed')
        }
      }
    })
  }

  async #sweepProject(projectId: string, now: number) {
    const [worktrees, states] = await Promise.all([
      this.workspaces.ticketWorktrees(projectId),
      this.previews.stateTickets(projectId),
    ])
    if (!worktrees.length && !states.length) return
    const tickets = new Map((await this.tickets.list(projectId)).map((t) => [t.id, t]))

    /** Tickets whose worktree stays: their preview state stays with it. */
    const kept = new Set<TicketId>()
    for (const worktree of worktrees) {
      const ticket = tickets.get(worktree.ticketId)
      if (!ticket) {
        await this.workspaces.removeWorktree(projectId, worktree.dir, {
          force: true,
          deleteBranch: true,
        })
        this.log.info({ project: projectId, dir: worktree.dir }, 'orphan worktree removed')
      } else if (!this.#unused(projectId, ticket, now)) {
        kept.add(ticket.id)
      } else if (await this.workspaces.removeWorktree(projectId, worktree.dir)) {
        this.#reported.delete(worktree.dir)
        this.log.info({ project: projectId, ticket: ticket.id }, 'worktree of done ticket removed')
      } else {
        kept.add(ticket.id)
        if (!this.#reported.has(worktree.dir)) {
          this.#reported.add(worktree.dir)
          this.log.warn(
            { project: projectId, ticket: ticket.id, dir: worktree.dir },
            'worktree of done ticket kept: uncommitted changes',
          )
        }
      }
    }

    for (const ticketId of states) {
      const ticket = tickets.get(ticketId)
      if (kept.has(ticketId) || (ticket && !this.#unused(projectId, ticket, now))) continue
      await this.previews.removeState(projectId, ticketId)
      this.log.info({ project: projectId, ticket: ticketId }, 'preview state removed')
    }
  }

  /** Archived or in Done for long enough, with no agent nor preview running. */
  #unused(projectId: string, ticket: Ticket, now: number): boolean {
    return (
      ticket.status === 'done' &&
      (!!ticket.archivedAt || now - doneSince(ticket) >= this.graceMs) &&
      !this.runs.list({ projectId, ticketId: ticket.id, status: ACTIVE_RUN_STATUSES }).length &&
      this.previews.get(projectId, ticket.id).status === 'stopped'
    )
  }

  async #removeDeleted(projectId: string, ticketId: TicketId) {
    try {
      await this.runs.stopTicket(projectId, ticketId)
      for (const worktree of await this.workspaces.ticketWorktrees(projectId)) {
        if (worktree.ticketId !== ticketId) continue
        await this.workspaces.removeWorktree(projectId, worktree.dir, {
          force: true,
          deleteBranch: true,
        })
      }
      await this.previews.removeState(projectId, ticketId)
    } catch (error) {
      this.log.error({ err: error, project: projectId, ticket: ticketId }, 'worktree not removed')
    }
  }

  #serial<T>(job: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(job)
    this.#queue = result.catch(() => undefined)
    return result
  }
}
