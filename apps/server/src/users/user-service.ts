import { rm } from 'node:fs/promises'
import { ACTIVE_RUN_STATUSES, DEFAULT_USER_ID, type UserSummary } from '@kanbrigade/shared'
import { asc, eq, sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { projects as projectsTable, sessions, skills, users } from '../db/schema.js'
import { conflict, notFound } from '../lib/http-error.js'
import { userDir } from '../lib/user-dirs.js'
import type { ProjectService } from '../projects/project-service.js'
import type { RunService } from '../runs/run-service.js'

/** How long the deletion of a user waits for their agents to stop. */
const STOP_TIMEOUT_MS = 30_000

/**
 * The users, for the administrators. They come from the SSO (created at their first login, their
 * role from its groups): an admin can only disable them, or delete them with everything they
 * own.
 */
export class UserService {
  constructor(
    private readonly db: Db,
    private readonly projects: Pick<ProjectService, 'list' | 'delete'>,
    private readonly runs: Pick<RunService, 'list' | 'cancel' | 'schedule'>,
    private readonly config: Pick<Config, 'dataDir'>,
    private readonly log: FastifyBaseLogger,
  ) {}

  list(): UserSummary[] {
    const counts = new Map(
      this.db
        .select({ userId: projectsTable.userId, n: sql<number>`count(*)` })
        .from(projectsTable)
        .groupBy(projectsTable.userId)
        .all()
        .map((row) => [row.userId, row.n]),
    )
    return this.db
      .select()
      .from(users)
      .orderBy(asc(users.createdAt))
      .all()
      .map((row) => ({
        id: row.id,
        login: row.login,
        name: row.name,
        email: row.email,
        role: row.role,
        createdAt: row.createdAt,
        lastLoginAt: row.lastLoginAt,
        lastSeenAt: row.lastSeenAt,
        disabled: row.disabled,
        projectCount: counts.get(row.id) ?? 0,
      }))
  }

  get(id: string): UserSummary {
    const user = this.list().find((u) => u.id === id)
    if (!user) throw notFound('Utilisateur')
    return user
  }

  isDisabled(id: string): boolean {
    return Boolean(
      this.db.select({ disabled: users.disabled }).from(users).where(eq(users.id, id)).get()
        ?.disabled,
    )
  }

  /**
   * Disables or enables a user. Disabled: their sessions are closed, their login refused, their
   * agents stopped, and the queued ones wait; their projects and settings stay.
   */
  async setDisabled(actorId: string, id: string, disabled: boolean): Promise<UserSummary> {
    this.get(id)
    if (id === actorId) throw conflict('Vous ne pouvez pas désactiver votre propre compte')
    this.db.update(users).set({ disabled }).where(eq(users.id, id)).run()
    if (disabled) {
      this.db.delete(sessions).where(eq(sessions.userId, id)).run()
      await this.#stopRuns(id, false)
      this.log.info({ user: id }, 'user disabled')
    } else {
      // Their queued runs may start.
      this.runs.schedule()
    }
    return this.get(id)
  }

  /**
   * Deletes a user and everything they own: agents stopped, projects with their files (clones,
   * worktrees, tickets, history), settings, skill library and HOME (their harness and forge
   * logins). Their repositories on the forges are not touched.
   */
  async delete(actorId: string, id: string): Promise<void> {
    const user = this.get(id)
    if (id === actorId) throw conflict('Vous ne pouvez pas supprimer votre propre compte')
    if (id === DEFAULT_USER_ID) {
      throw conflict('Le compte repris du mode mono-utilisateur ne peut pas être supprimé')
    }
    await this.#stopRuns(id, true)
    for (const project of this.projects.list(id)) await this.projects.delete(project.id)
    this.db.delete(skills).where(eq(skills.userId, id)).run()
    // Sessions and settings follow through cascade.
    this.db.delete(users).where(eq(users.id, id)).run()
    await rm(userDir(this.config, id), { recursive: true, force: true })
    this.log.info({ user: user.login }, 'user deleted')
  }

  /** Stops the agents of the user's projects; `wait`: until they are all stopped. */
  async #stopRuns(id: string, wait: boolean) {
    const projectIds = this.projects.list(id).map((p) => p.id)
    if (!projectIds.length) return
    const active = () => this.runs.list({ projectIds, status: ACTIVE_RUN_STATUSES })
    for (const run of active()) await this.runs.cancel(run.id).catch(() => undefined)
    if (!wait) return
    const deadline = Date.now() + STOP_TIMEOUT_MS
    while (active().length) {
      if (Date.now() > deadline) {
        throw conflict('Des agents de cet utilisateur tournent encore : réessayez dans un instant')
      }
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}
