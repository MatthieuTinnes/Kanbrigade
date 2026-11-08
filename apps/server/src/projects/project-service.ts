import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CreateProjectBody,
  detectForge,
  ProjectId,
  repoName,
  slugify,
  type HarnessId,
  type Project,
  type ProjectSummary,
  type UpdateProjectBody,
} from '@kanbrigade/shared'
import { eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import { projects } from '../db/schema.js'
import type { DevToolService } from '../dev-tools/dev-tool-service.js'
import type { EventBus } from '../events/event-bus.js'
import { conflict, HttpError, notFound } from '../lib/http-error.js'
import { FsTicketStore } from '../tickets/fs-ticket-store.js'
import type { TicketStore } from '../tickets/ticket-store.js'
import type { Workspaces } from './workspaces.js'

type ProjectRow = typeof projects.$inferSelect

export interface ProjectStats {
  runningCount(projectId: string): number
  questionCount(projectId: string): number
  /** Runs queued, running or paused. */
  activeCount(projectId: string): number
}

export class ProjectService {
  readonly #stores = new Map<string, TicketStore>()
  #stats?: ProjectStats

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly workspaces: Workspaces,
    private readonly projectsDir: string,
    private readonly log: FastifyBaseLogger,
    /** Step harnesses of a project created without agents: the first installed one. */
    private readonly defaultHarness: () => HarnessId,
    private readonly devTools: Pick<DevToolService, 'ensure'>,
  ) {}

  /** Wired afterwards: the run service itself depends on the projects. */
  setStats(stats: ProjectStats) {
    this.#stats = stats
  }

  list(): Project[] {
    return this.db.select().from(projects).all().map(toProject)
  }

  get(id: string): Project {
    const row = this.db.select().from(projects).where(eq(projects.id, id)).get()
    if (!row) throw notFound('Projet')
    return toProject(row)
  }

  async summaries(): Promise<ProjectSummary[]> {
    return Promise.all(this.list().map((p) => this.summary(p)))
  }

  async summary(project: Project): Promise<ProjectSummary> {
    const tickets = project.status === 'ready' ? await this.tickets(project.id).list() : []
    return {
      ...project,
      ticketCount: tickets.length,
      runningCount: this.#stats?.runningCount(project.id) ?? 0,
      questionCount: this.#stats?.questionCount(project.id) ?? 0,
      worktreeCount: await this.workspaces.worktreeCount(project.id),
    }
  }

  /** Saves the project then clones the repository in the background. */
  create(input: CreateProjectBody): Project {
    const body = CreateProjectBody.parse(input)
    const name = body.name ?? repoName(body.repoUrl)
    const id = this.availableId(name)
    const harness = this.defaultHarness()

    this.db
      .insert(projects)
      .values({
        id,
        name,
        repoUrl: body.repoUrl,
        forge: detectForge(body.repoUrl),
        // Empty until the clone, which reads the repository's default branch.
        defaultBranch: body.defaultBranch ?? '',
        ticketStore: body.ticketStore,
        defaultAgents: body.defaultAgents ?? { spec: harness, dev: harness, review: harness },
        models: body.models,
        mise: body.mise,
        git: body.git,
        agentPrompts: body.agentPrompts,
        mcpServers: body.mcpServers,
        skills: body.skills,
        android: body.android,
        preview: body.preview,
        autoRun: body.autoRun,
        autoReview: body.autoReview,
        archiveAfterDays: body.archiveAfterDays,
        status: 'cloning',
      })
      .run()
    const project = this.get(id)
    void this.#publish(project)
    void this.#clone(project)
    this.#requireTools(project)
    return project
  }

  /** Free id for a project of this name, otherwise a 400 or 409 error. */
  availableId(name: string): string {
    const id = slugify(name)
    if (!ProjectId.safeParse(id).success) throw new HttpError(400, 'Nom de projet invalide')
    if (this.db.select().from(projects).where(eq(projects.id, id)).get()) {
      throw conflict(`Le projet « ${id} » existe déjà`)
    }
    return id
  }

  async update(id: string, patch: UpdateProjectBody): Promise<Project> {
    this.get(id)
    this.db.update(projects).set(patch).where(eq(projects.id, id)).run()
    const project = this.get(id)
    await this.#publish(project)
    this.#requireTools(project)
    return project
  }

  /** Drops the activations of the servers no longer in the MCP catalog. */
  async pruneMcpServers(catalog: string[]) {
    const known = new Set(catalog)
    for (const project of this.list()) {
      const names = Object.keys(project.mcpServers)
      if (names.every((name) => known.has(name))) continue
      const mcpServers = Object.fromEntries(
        Object.entries(project.mcpServers).filter(([name]) => known.has(name)),
      )
      this.db.update(projects).set({ mcpServers }).where(eq(projects.id, project.id)).run()
      await this.#publish(this.get(project.id))
    }
  }

  /** Drops the activations of a skill deleted from the library. */
  async pruneSkill(name: string) {
    for (const project of this.list()) {
      if (!(name in project.skills)) continue
      const skills = Object.fromEntries(
        Object.entries(project.skills).filter(([skill]) => skill !== name),
      )
      this.db.update(projects).set({ skills }).where(eq(projects.id, project.id)).run()
      await this.#publish(this.get(project.id))
    }
  }

  /** Installs mise and the Android SDK once a project enables them, before its first agent. */
  #requireTools(project: Project) {
    if (project.mise) void this.devTools.ensure('mise')
    if (project.android) void this.devTools.ensure('android-sdk')
  }

  /**
   * Deletes the project, its history (runs, PR tracking) and its files:
   * clone, worktrees and tickets. The remote repository is not touched.
   */
  async delete(id: string): Promise<void> {
    const project = this.get(id)
    if (project.status === 'cloning') throw conflict('Le dépôt est en cours de clonage')
    if (this.#stats?.activeCount(id)) {
      throw conflict('Des agents tournent sur ce projet : arrêtez-les avant de le supprimer')
    }

    // The runs, questions, reviews and PR tracking follow through cascade.
    this.db.delete(projects).where(eq(projects.id, id)).run()
    this.#stores.delete(id)
    this.events.publish({ type: 'project.deleted', projectId: id })
    try {
      await Promise.all([
        this.workspaces.remove(id),
        rm(join(this.projectsDir, id), { recursive: true, force: true }),
      ])
    } catch (error) {
      this.log.error({ err: error, project: id }, 'files of the deleted project not removed')
    }
  }

  /** Ticket store of the project: data volume or the repository's `.kanban/` folder. */
  tickets(projectId: string): TicketStore {
    let store = this.#stores.get(projectId)
    if (!store) {
      const project = this.get(projectId)
      const dir =
        project.ticketStore === 'repo'
          ? join(this.workspaces.repoDir(projectId), '.kanban')
          : join(this.projectsDir, projectId, 'tickets')
      store = new FsTicketStore(dir)
      this.#stores.set(projectId, store)
    }
    return store
  }

  async publish(projectId: string) {
    await this.#publish(this.get(projectId))
  }

  async #clone(project: Project) {
    try {
      const defaultBranch = await this.workspaces.clone(project)
      this.db
        .update(projects)
        .set({ defaultBranch, status: 'ready', error: null })
        .where(eq(projects.id, project.id))
        .run()
    } catch (error) {
      this.log.error({ err: error, project: project.id }, 'clone failed')
      this.db
        .update(projects)
        .set({ status: 'error', error: (error as Error).message })
        .where(eq(projects.id, project.id))
        .run()
    }
    await this.#publish(this.get(project.id))
  }

  async #publish(project: Project) {
    this.events.publish({ type: 'project.updated', project: await this.summary(project) })
  }
}

function toProject(row: ProjectRow): Project {
  return {
    ...row,
    error: row.error ?? undefined,
  }
}
