import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CreateProjectBody,
  DEFAULT_PROJECT_PREVIEW,
  DEFAULT_USER_ID,
  detectForge,
  findProfile,
  presetProfiles,
  ProjectId,
  repoName,
  SECRET_MASK,
  slugify,
  workflowRoles,
  type AgentProfile,
  type DefaultAgents,
  type HarnessId,
  type Project,
  type ProjectPreview,
  type ProjectSummary,
  type UpdateProjectBody,
  type Workflow,
} from '@kanbrigade/shared'
import { and, eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import { projects } from '../db/schema.js'
import type { DevToolService } from '../dev-tools/dev-tool-service.js'
import type { EventBus } from '../events/event-bus.js'
import { badRequest, conflict, notFound } from '../lib/http-error.js'
import type { SettingsService } from '../settings/settings-service.js'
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
  /** Owner of each project, still known while `project.deleted` is published. */
  readonly #owners = new Map<string, string>()
  /** Clones and updates being published, which nobody waits for but `stop`. */
  readonly #background = new Set<Promise<void>>()
  #stats?: ProjectStats

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly workspaces: Workspaces,
    private readonly projectsDir: string,
    private readonly log: FastifyBaseLogger,
    /**
     * Harness of a profile that names none: the first installed one. None: the profile keeps
     * none, and its runs take the first harness ready when they start.
     */
    private readonly defaultHarness: () => HarnessId | undefined,
    private readonly devTools: Pick<DevToolService, 'ensure'>,
    /** The agent profiles of the library, completed by the templates' presets when needed. */
    private readonly settings: Pick<SettingsService, 'forUser' | 'update'>,
  ) {}

  /** Wired afterwards: the run service itself depends on the projects. */
  setStats(stats: ProjectStats) {
    this.#stats = stats
  }

  /**
   * Waits for the clones and the updates being published: they still use the database. Called
   * once nothing else changes the projects.
   */
  async stop() {
    while (this.#background.size) await Promise.allSettled(this.#background)
  }

  /** Projects of a user (`owner`), or of everyone. */
  list(owner?: string): Project[] {
    return this.db
      .select()
      .from(projects)
      .where(owner === undefined ? undefined : eq(projects.userId, owner))
      .all()
      .map(toProject)
  }

  /** Id of the user who owns the project; undefined if it does not exist. */
  ownerOf(id: string): string | undefined {
    let owner = this.#owners.get(id)
    if (owner === undefined) {
      owner = this.db
        .select({ userId: projects.userId })
        .from(projects)
        .where(eq(projects.id, id))
        .get()?.userId
      if (owner !== undefined) this.#owners.set(id, owner)
    }
    return owner
  }

  get(id: string): Project {
    const row = this.db.select().from(projects).where(eq(projects.id, id)).get()
    if (!row) throw notFound('projectNotFound')
    return toProject(row)
  }

  async summaries(owner?: string): Promise<ProjectSummary[]> {
    return Promise.all(this.list(owner).map((p) => this.summary(p)))
  }

  async summary(project: Project): Promise<ProjectSummary> {
    const { tickets, invalid } =
      project.status === 'ready'
        ? await this.tickets(project.id).scan()
        : { tickets: [], invalid: [] }
    return {
      ...maskProject(project),
      ticketCount: tickets.length,
      invalidTickets: invalid,
      runningCount: this.#stats?.runningCount(project.id) ?? 0,
      questionCount: this.#stats?.questionCount(project.id) ?? 0,
      worktreeCount: await this.workspaces.worktreeCount(project.id),
    }
  }

  /** Saves the project of `owner` then clones the repository in the background. */
  create(input: CreateProjectBody, owner: string = DEFAULT_USER_ID): Project {
    const body = CreateProjectBody.parse(input)
    const name = body.name ?? repoName(body.repoUrl)
    const id = this.availableId(name, owner)
    const workflow = this.#withProfiles(body.workflow, owner)

    this.db
      .insert(projects)
      .values({
        id,
        userId: owner,
        name,
        repoUrl: body.repoUrl,
        forge: detectForge(body.repoUrl),
        // Empty until the clone, which reads the repository's default branch.
        defaultBranch: body.defaultBranch ?? '',
        ticketStore: body.ticketStore,
        workflow,
        defaultAgents: this.#harnesses(workflow, body.defaultAgents, owner),
        models: body.models,
        efforts: body.efforts,
        mise: body.mise,
        git: body.git,
        agentPrompts: body.agentPrompts,
        mcpServers: body.mcpServers,
        skills: body.skills,
        android: body.android,
        preview: body.preview,
        autoRun: body.autoRun,
        archiveAfterDays: body.archiveAfterDays,
        status: 'cloning',
      })
      .run()
    const project = this.get(id)
    void this.#publish(project)
    void this.#track(this.#clone(project))
    this.#requireTools(project)
    return project
  }

  /**
   * Free id for a project of this name: 400 if the name gives none, 409 if `owner` already has
   * it. Ids are unique across users (they name the clone and worktree folders): another user's
   * project of the same name gets a suffix, without revealing it.
   */
  availableId(name: string, owner: string = DEFAULT_USER_ID): string {
    const id = slugify(name)
    if (!ProjectId.safeParse(id).success) throw badRequest('projectNameInvalid')
    const taken = (candidate: string) =>
      this.db
        .select({ userId: projects.userId })
        .from(projects)
        .where(eq(projects.id, candidate))
        .get()
    if (
      this.db
        .select()
        .from(projects)
        .where(and(eq(projects.id, id), eq(projects.userId, owner)))
        .get()
    ) {
      throw conflict('projectExists', { id })
    }
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? id : `${id.slice(0, 60)}-${n}`
      if (!taken(candidate)) return candidate
    }
  }

  /**
   * A new workflow brings the presets of its unknown profiles into the library, and moves the
   * tickets of its removed columns where `columnMoves` says: a ticket left behind refuses it.
   */
  async update(id: string, patch: UpdateProjectBody): Promise<Project> {
    const current = this.get(id)
    const { columnMoves = {}, ...values } = patch
    let stranded: { id: number; to: string }[] = []
    if (values.workflow) {
      stranded = await this.#stranded(current, values.workflow, columnMoves)
      const owner = this.ownerOf(id) ?? DEFAULT_USER_ID
      values.workflow = this.#withProfiles(values.workflow, owner)
      values.defaultAgents = this.#harnesses(
        values.workflow,
        values.defaultAgents ?? current.defaultAgents,
        owner,
      )
    }
    if (values.preview) values.preview = unmaskPreview(values.preview, current.preview)
    this.db.update(projects).set(values).where(eq(projects.id, id)).run()
    await this.moveTickets(id, stranded)
    const project = this.get(id)
    await this.#publish(project)
    this.#requireTools(project)
    return project
  }

  /**
   * Refuses a library of `owner` without a profile one of their projects' workflow still
   * launches. Called before the settings change.
   */
  assertProfilesKept(profiles: readonly AgentProfile[], owner: string) {
    for (const project of this.list(owner)) {
      const missing = workflowRoles(project.workflow).find((role) => !findProfile(profiles, role))
      if (missing) {
        throw conflict('profileStillUsed', { profile: missing, project: project.name })
      }
    }
  }

  /** Adds to the owner's library the presets of the profiles the workflow names but it lacks. */
  #withProfiles(workflow: Workflow, owner: string): Workflow {
    const settings = this.settings.forUser(owner)
    const library = settings.agentProfiles
    const missing = workflowRoles(workflow).filter((role) => !findProfile(library, role))
    if (!missing.length) return workflow
    const presets = presetProfiles(settings.language)
    const added = missing.map((role) => {
      const preset = findProfile(presets, role)
      if (!preset) throw badRequest('agentProfileUnknown', { role })
      return preset
    })
    this.settings.update(owner, { agentProfiles: [...library, ...added] }, { admin: false })
    return workflow
  }

  /** Harness of each profile the workflow launches: the chosen one, the profile's, or the default. */
  #harnesses(workflow: Workflow, chosen: DefaultAgents, owner: string): DefaultAgents {
    const library = this.settings.forUser(owner).agentProfiles
    const harnesses = { ...chosen }
    for (const role of workflowRoles(workflow)) {
      const harness =
        harnesses[role] ?? findProfile(library, role)?.harness ?? this.defaultHarness()
      if (harness) harnesses[role] = harness
    }
    return harnesses
  }

  /** Tickets of the columns the new workflow removes, with the column each one goes to. */
  async #stranded(
    project: Project,
    workflow: Workflow,
    moves: Record<string, string>,
  ): Promise<{ id: number; to: string }[]> {
    if (project.status !== 'ready') return []
    const kept = new Set(workflow.columns.map((c) => c.id))
    const removed = new Set(project.workflow.columns.map((c) => c.id).filter((c) => !kept.has(c)))
    if (!removed.size) return []
    const tickets = (await this.tickets(project.id).list()).filter((t) => removed.has(t.status))
    return tickets.map((ticket) => {
      const to = moves[ticket.status]
      if (!to || !kept.has(to)) {
        throw conflict('columnHasTickets', { column: ticket.status })
      }
      return { id: ticket.id, to }
    })
  }

  /** Moves the stranded tickets to the end of their new column, without starting any agent. */
  async moveTickets(projectId: string, stranded: { id: number; to: string }[]) {
    if (!stranded.length) return
    const store = this.tickets(projectId)
    for (const { id, to } of stranded) {
      const change = await store.update(id, { status: to, position: 'end' })
      if (change) this.events.publish({ type: 'ticket.updated', projectId, ticket: change.after })
    }
  }

  /** Drops from the projects of `owner` the servers no longer in their MCP catalog. */
  async pruneMcpServers(catalog: string[], owner: string) {
    const known = new Set(catalog)
    for (const project of this.list(owner)) {
      const names = Object.keys(project.mcpServers)
      if (names.every((name) => known.has(name))) continue
      const mcpServers = Object.fromEntries(
        Object.entries(project.mcpServers).filter(([name]) => known.has(name)),
      )
      this.db.update(projects).set({ mcpServers }).where(eq(projects.id, project.id)).run()
      await this.#publish(this.get(project.id))
    }
  }

  /** Drops from the projects of `owner` a skill deleted from their library. */
  async pruneSkill(name: string, owner: string) {
    for (const project of this.list(owner)) {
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
    if (project.status === 'cloning') throw conflict('projectCloning')
    if (this.#stats?.activeCount(id)) {
      throw conflict('projectAgentsRunning')
    }

    // The runs, questions, reviews and PR tracking follow through cascade.
    this.db.delete(projects).where(eq(projects.id, id)).run()
    this.#stores.delete(id)
    this.events.publish({ type: 'project.deleted', projectId: id })
    this.#owners.delete(id)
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
      store = new FsTicketStore(
        dir,
        () => this.get(projectId).workflow.done,
        (invalid) =>
          this.log.warn({ project: projectId, ...invalid }, 'invalid ticket file left out'),
      )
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

  #publish(project: Project): Promise<void> {
    return this.#track(
      this.summary(project).then((summary) =>
        this.events.publish({ type: 'project.updated', project: summary }),
      ),
    )
  }

  /** Has `stop` wait for the work; its failure stays the caller's. */
  #track(work: Promise<void>): Promise<void> {
    const tracked = work.finally(() => this.#background.delete(tracked))
    this.#background.add(tracked)
    return tracked
  }
}

/** The owner stays on the server; the automations' settings go through their own API. */
function toProject(row: ProjectRow): Project {
  const project: Project & Partial<Pick<ProjectRow, 'userId' | 'automationSettings'>> = {
    ...row,
    preview: { ...DEFAULT_PROJECT_PREVIEW, ...row.preview },
    error: row.error ?? undefined,
  }
  delete project.userId
  delete project.automationSettings
  return project
}

/**
 * The project for the browser: the content of the preview's files is a secret (`.env`), masked
 * like the values of the MCP servers.
 */
export function maskProject<T extends Project>(project: T): T {
  const files = project.preview.files.map((file) =>
    file.content ? { ...file, content: SECRET_MASK } : file,
  )
  return { ...project, preview: { ...project.preview, files } }
}

/** A file sent back masked keeps its stored content (same path); a new path gets none. */
export function unmaskPreview(preview: ProjectPreview, stored: ProjectPreview): ProjectPreview {
  const files = preview.files.map((file) =>
    file.content === SECRET_MASK
      ? { ...file, content: stored.files.find((old) => old.path === file.path)?.content ?? '' }
      : file,
  )
  return { ...preview, files }
}
