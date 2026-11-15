import { ACTIVE_RUN_STATUSES, type JobStatus, type Ticket, type TicketId } from '@kanbrigade/shared'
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
 * - in every case, the processes still running in the worktree are stopped first, and a folder
 *   git no longer knows (rewritten by such a process after an earlier removal) goes too;
 * - a ticket archived, or in Done for `graceMs`, with no agent nor preview running: its
 *   worktree is removed if it has no uncommitted changes, then its preview state. The local
 *   branch stays, so moving the ticket back recreates the worktree with its commits;
 * - a worktree or preview state whose ticket no longer exists (deleted before this cleanup
 *   existed): like a deleted ticket.
 *
 * `clean` does the same for one project on demand, without waiting for the delay and dropping
 * the uncommitted changes.
 */
export class WorktreeCleaner {
  #timer?: NodeJS.Timeout
  /** One cleanup at a time: a deletion and a sweep never remove the same folder together. */
  #queue: Promise<unknown> = Promise.resolve()
  /** Dirty worktrees already reported, so that every sweep does not log them again. */
  readonly #reported = new Set<string>()
  #lastSweep?: { at: number; removed: number; error?: string }
  #nextSweep?: number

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
    this.#nextSweep = Date.now() + SWEEP_INTERVAL_MS
    this.#timer = setInterval(() => {
      this.#nextSweep = Date.now() + SWEEP_INTERVAL_MS
      void this.sweep()
    }, SWEEP_INTERVAL_MS).unref()
  }

  /** Last and next sweeps, for the system page. */
  status(): JobStatus & { removed: number } {
    const last = this.#lastSweep
    return {
      lastAt: last && new Date(last.at).toISOString(),
      nextAt: this.#nextSweep ? new Date(this.#nextSweep).toISOString() : undefined,
      error: last?.error,
      removed: last?.removed ?? 0,
    }
  }

  /** When the sweep may remove the worktree of this done ticket. */
  removableAt(ticket: Ticket): number {
    return ticket.archivedAt ? Date.parse(ticket.archivedAt) : doneSince(ticket) + this.graceMs
  }

  /**
   * Removes now the worktrees of the project's done tickets with no agent nor preview running,
   * uncommitted changes included, and the orphan ones. Returns how many went.
   */
  clean(projectId: string): Promise<number> {
    return this.#serial(async () => {
      const { removed, error } = await this.#sweepProject(projectId, Date.now(), true)
      if (error) throw error
      return removed
    })
  }

  async stop() {
    clearInterval(this.#timer)
    await this.#queue
  }

  sweep(now = Date.now()): Promise<void> {
    return this.#serial(async () => {
      let removed = 0
      let failure: string | undefined
      for (const project of this.projects.list()) {
        if (project.status !== 'ready') continue
        try {
          const result = await this.#sweepProject(project.id, now)
          removed += result.removed
          failure ??= result.error?.message
        } catch (error) {
          failure ??= (error as Error).message
          this.log.error({ err: error, project: project.id }, 'worktree cleanup failed')
        }
      }
      this.#lastSweep = { at: Date.now(), removed, error: failure }
    })
  }

  /**
   * Returns the number of worktrees removed, and the first failure: a worktree that cannot go
   * does not keep the others; `force` skips the delay and drops changes.
   */
  async #sweepProject(
    projectId: string,
    now: number,
    force = false,
  ): Promise<{ removed: number; error?: Error }> {
    const [worktrees, states] = await Promise.all([
      this.workspaces.ticketWorktrees(projectId),
      this.previews.stateTickets(projectId),
    ])
    if (!worktrees.length && !states.length) return { removed: 0 }
    let removed = 0
    let failure: Error | undefined
    const unused = (ticket: Ticket) => this.#unused(projectId, ticket, force ? Infinity : now)
    const tickets = new Map((await this.tickets.list(projectId)).map((t) => [t.id, t]))

    /** Tickets whose worktree stays: their preview state stays with it. */
    const kept = new Set<TicketId>()
    for (const worktree of worktrees) {
      const ticket = tickets.get(worktree.ticketId)
      try {
        if (!ticket) {
          await this.previews.removeState(projectId, worktree.ticketId)
          await this.workspaces.removeWorktree(projectId, worktree.dir, {
            force: true,
            deleteBranch: true,
          })
          removed++
          this.log.info({ project: projectId, dir: worktree.dir }, 'orphan worktree removed')
        } else if (!unused(ticket)) {
          kept.add(ticket.id)
        } else if (await this.workspaces.removeWorktree(projectId, worktree.dir, { force })) {
          removed++
          this.#reported.delete(worktree.dir)
          this.log.info(
            { project: projectId, ticket: ticket.id },
            'worktree of done ticket removed',
          )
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
      } catch (error) {
        failure ??= error as Error
        kept.add(worktree.ticketId)
        this.log.error(
          { err: error, project: projectId, dir: worktree.dir },
          'worktree not removed',
        )
      }
    }

    for (const ticketId of states) {
      const ticket = tickets.get(ticketId)
      if (kept.has(ticketId) || (ticket && !unused(ticket))) continue
      await this.previews.removeState(projectId, ticketId)
      this.log.info({ project: projectId, ticket: ticketId }, 'preview state removed')
    }
    return { removed, error: failure }
  }

  /** Archived or in Done for long enough, with no agent nor preview running. */
  #unused(projectId: string, ticket: Ticket, now: number): boolean {
    const done = this.projects.list().find((p) => p.id === projectId)?.workflow.done
    return (
      ticket.status === done &&
      now >= this.removableAt(ticket) &&
      !this.runs.list({ projectId, ticketId: ticket.id, status: ACTIVE_RUN_STATUSES }).length &&
      this.previews.get(projectId, ticket.id).status === 'stopped'
    )
  }

  async #removeDeleted(projectId: string, ticketId: TicketId) {
    try {
      // Agents and preview stop first: a server still running would write in the folder again.
      await this.runs.stopTicket(projectId, ticketId)
      await this.previews.removeState(projectId, ticketId)
      for (const worktree of await this.workspaces.ticketWorktrees(projectId)) {
        if (worktree.ticketId !== ticketId) continue
        await this.workspaces.removeWorktree(projectId, worktree.dir, {
          force: true,
          deleteBranch: true,
        })
      }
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
