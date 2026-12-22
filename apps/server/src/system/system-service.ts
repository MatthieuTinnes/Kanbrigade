import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { cpus, freemem, loadavg, totalmem } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_USER_ID,
  StorageCategoryId,
  type DiskVolume,
  type Project,
  type ProjectUsage,
  type ServerInfo,
  type StorageCategory,
  type StorageScan,
  type SystemActivity,
  type SystemReport,
  type SystemTool,
  type Ticket,
  type UserActivity,
  type UserUsage,
  type WorktreeUsage,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { BrowserService } from '../browser/browser-service.js'
import type { ChatService } from '../chat/chat-service.js'
import type { Config } from '../config.js'
import type { DevToolService } from '../dev-tools/dev-tool-service.js'
import type { ForgeCliService } from '../forges/forge-clis.js'
import type { AutomationService } from '../automations/automation-service.js'
import type { ForgeService } from '../forges/forge-service.js'
import type { HarnessService } from '../harnesses/harness-service.js'
import { notFound } from '../lib/http-error.js'
import { tryExec } from '../lib/exec.js'
import type { PreviewService } from '../previews/preview-service.js'
import type { ProjectService } from '../projects/project-service.js'
import type { WorktreeCleaner } from '../projects/worktree-cleaner.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { RunService } from '../runs/run-service.js'
import { VERSION } from '../lib/version.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import type { UsageService } from '../usage/usage-service.js'
import type { UserService } from '../users/user-service.js'
import { fileSize, folderSizes, volumeUsage } from './disk-usage.js'

/** Top-level folders of `DATA_DIR` with a category of their own; the rest is "other". */
const FOLDER_CATEGORIES: Partial<Record<string, StorageCategoryId>> = {
  worktrees: 'worktrees',
  tools: 'tools',
  repos: 'repos',
  harnesses: 'harnesses',
  previews: 'previews',
  home: 'home',
}

/** Entries listed per category, the largest. */
const MAX_ENTRIES = 8

export interface SystemDeps {
  config: Pick<Config, 'dataDir' | 'toolsDir' | 'dbFile' | 'migrationsDir' | 'internalUrl'>
  settings: Pick<SettingsService, 'instance'>
  projects: Pick<ProjectService, 'list' | 'ownerOf'>
  users: Pick<UserService, 'list'>
  tickets: Pick<TicketService, 'list'>
  workspaces: Pick<Workspaces, 'ticketWorktrees' | 'status'>
  runs: Pick<RunService, 'list'>
  usage: Pick<UsageService, 'runCountsByOwner'>
  chat: Pick<ChatService, 'openSessions' | 'openSessionProjects'>
  previews: Pick<PreviewService, 'list' | 'get'>
  browser: Pick<BrowserService, 'stats'>
  forge: Pick<ForgeService, 'pollStatus'>
  automations: Pick<AutomationService, 'pollStatus'>
  cleaner: Pick<WorktreeCleaner, 'status' | 'removableAt' | 'clean'>
  harnesses: Pick<HarnessService, 'list'>
  clis: Pick<ForgeCliService, 'list'>
  devTools: Pick<DevToolService, 'list'>
  log: FastifyBaseLogger
}

/**
 * State of the platform for the system page: disk space (volumes, `DATA_DIR` by category and by
 * project), installed tools, background activity and technical details. Measuring the folders
 * walks the whole data tree, so the last scan is kept and redone on demand only.
 */
export class SystemService {
  #storage: StorageScan | null = null
  #scan?: Promise<StorageScan>
  readonly #startedAt = new Date(Date.now() - process.uptime() * 1000).toISOString()
  readonly #build: Promise<{ commit?: string; migration?: string }>

  constructor(private readonly deps: SystemDeps) {
    this.#build = this.#readBuild()
  }

  async report(): Promise<SystemReport> {
    return {
      server: await this.#server(),
      volumes: await this.#volumes(),
      activity: this.#activity(),
      tools: this.#tools(),
      storage: this.#storage,
      scanning: !!this.#scan,
    }
  }

  /** Measures the disk again; a scan already running is shared. */
  scan(): Promise<StorageScan> {
    this.#scan ??= this.#measure()
      .then((scan) => (this.#storage = scan))
      .finally(() => (this.#scan = undefined))
    return this.#scan
  }

  /** Removes the project's done and orphan worktrees now (see `WorktreeCleaner.clean`). */
  async clean(projectId: string): Promise<number> {
    if (!this.deps.projects.list().some((p) => p.id === projectId)) {
      throw notFound('projectNotFound')
    }
    const removed = await this.deps.cleaner.clean(projectId)
    this.deps.log.info({ project: projectId, removed }, 'worktrees cleaned up on demand')
    return removed
  }

  // ── Storage ─────────────────────────────────────────────────────────────

  async #measure(): Promise<StorageScan> {
    const { dataDir } = this.deps.config
    const started = Date.now()
    const sizes = await folderSizes(dataDir, 3)

    const categories = new Map<StorageCategoryId, StorageCategory>(
      StorageCategoryId.options.map((id) => [id, { id, bytes: 0, entries: [] }]),
    )
    for (const entry of await readdir(dataDir, { withFileTypes: true }).catch(() => [])) {
      const bytes = entry.isDirectory()
        ? (sizes.get(entry.name) ?? 0)
        : await fileSize(join(dataDir, entry.name))
      const id = FOLDER_CATEGORIES[entry.name] ?? 'other'
      const category = categories.get(id)!
      category.bytes += bytes
      if (id === 'other') {
        category.entries.push({ name: entry.name, bytes })
        continue
      }
      // A category's entries are its subfolders.
      for (const [path, size] of sizes) {
        if (path.startsWith(`${entry.name}/`) && path.split('/').length === 2) {
          category.entries.push({ name: path, bytes: size })
        }
      }
    }
    for (const category of categories.values()) {
      category.entries = category.entries
        .filter((e) => e.bytes > 0)
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, MAX_ENTRIES)
    }

    const projects: ProjectUsage[] = []
    for (const project of this.deps.projects.list()) {
      const userId = this.deps.projects.ownerOf(project.id) ?? DEFAULT_USER_ID
      projects.push(await this.#projectUsage(project, userId, sizes))
    }
    projects.sort((a, b) => b.totalBytes - a.totalBytes)
    const users = this.#userUsage(projects)

    const all = [...categories.values()]
    return {
      scannedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      totalBytes: all.reduce((sum, c) => sum + c.bytes, 0),
      categories: all,
      projects,
      users,
    }
  }

  /** Sums each owner's projects, largest first. */
  #userUsage(projects: ProjectUsage[]): UserUsage[] {
    const names = this.#userNames()
    const users = new Map<string, UserUsage>()
    for (const p of projects) {
      let user = users.get(p.userId)
      if (!user) {
        user = {
          userId: p.userId,
          name: names.get(p.userId) ?? p.userId,
          projectCount: 0,
          repoBytes: 0,
          worktreeBytes: 0,
          previewBytes: 0,
          apkBytes: 0,
          totalBytes: 0,
          reclaimableBytes: 0,
        }
        users.set(p.userId, user)
      }
      user.projectCount++
      user.repoBytes += p.repoBytes
      user.worktreeBytes += p.worktreeBytes
      user.previewBytes += p.previewBytes
      user.apkBytes += p.apkBytes
      user.totalBytes += p.totalBytes
      user.reclaimableBytes += p.reclaimableBytes
    }
    return [...users.values()].sort((a, b) => b.totalBytes - a.totalBytes)
  }

  /** Display name of each known user (the `default` user may have no row). */
  #userNames(): Map<string, string> {
    return new Map(this.deps.users.list().map((u) => [u.id, u.name || u.login || u.id]))
  }

  /**
   * Folder sizes of the project, and the state of each ticket worktree. Without its tickets (a
   * project still cloning or whose clone failed, or tickets that cannot be read), the worktrees
   * cannot be told apart: only the sizes are reported, and nothing is counted as reclaimable.
   */
  async #projectUsage(
    project: Pick<Project, 'id' | 'name' | 'status'>,
    userId: string,
    sizes: Map<string, number>,
  ): Promise<ProjectUsage> {
    const { id: projectId, name } = project
    const tickets = await this.#tickets(project)
    const worktrees: WorktreeUsage[] = []
    const chatBytes = sizes.get(`worktrees/${projectId}/.chat`)
    if (chatBytes) worktrees.push({ name: '.chat', bytes: chatBytes, state: 'chat' })

    let reclaimableBytes = 0
    // Without its tickets the worktrees cannot be told apart.
    const ticketWorktrees = tickets ? await this.deps.workspaces.ticketWorktrees(projectId) : []
    for (const worktree of ticketWorktrees) {
      const folder = worktree.dir.split(/[\\/]/).pop()!
      const bytes = sizes.get(`worktrees/${projectId}/${folder}`) ?? 0
      const usage = await this.#worktreeUsage(
        projectId,
        worktree.dir,
        tickets?.get(worktree.ticketId),
      )
      worktrees.push({ name: folder, bytes, ticketId: worktree.ticketId, ...usage })
      if (usage.state === 'done' || usage.state === 'orphan') {
        reclaimableBytes +=
          bytes + (sizes.get(`previews/${projectId}/ticket-${worktree.ticketId}`) ?? 0)
      }
    }
    worktrees.sort((a, b) => b.bytes - a.bytes)

    const repoBytes = sizes.get(`repos/${projectId}`) ?? 0
    const worktreeBytes = sizes.get(`worktrees/${projectId}`) ?? 0
    const previewBytes = sizes.get(`previews/${projectId}`) ?? 0
    const apkBytes = sizes.get(`apks/${projectId}`) ?? 0
    return {
      projectId,
      name,
      userId,
      repoBytes,
      worktreeBytes,
      previewBytes,
      apkBytes,
      totalBytes: repoBytes + worktreeBytes + previewBytes + apkBytes,
      reclaimableBytes,
      worktrees,
    }
  }

  /** The project's tickets by id, `undefined` when they cannot be read. */
  async #tickets(
    project: Pick<Project, 'id' | 'status'>,
  ): Promise<Map<number, Ticket> | undefined> {
    if (project.status !== 'ready') return undefined
    try {
      return new Map((await this.deps.tickets.list(project.id)).map((t) => [t.id, t]))
    } catch (error) {
      this.deps.log.warn({ err: error, project: project.id }, 'tickets not read for the scan')
      return undefined
    }
  }

  async #worktreeUsage(
    projectId: string,
    dir: string,
    ticket: Ticket | undefined,
  ): Promise<Omit<WorktreeUsage, 'name' | 'bytes' | 'ticketId'>> {
    if (!ticket) return { state: 'orphan' }
    const base = { title: ticket.title, column: ticket.status }
    const active = this.deps.runs.list({
      projectId,
      ticketId: ticket.id,
      status: ['queued', 'running', 'waiting_input'],
    })
    if (active.length) return { ...base, state: 'running' }
    if (this.deps.previews.get(projectId, ticket.id).status !== 'stopped') {
      return { ...base, state: 'preview' }
    }
    const done = this.deps.projects.list().find((p) => p.id === projectId)?.workflow.done
    if (ticket.status !== done) return { ...base, state: 'open' }
    return {
      ...base,
      state: 'done',
      dirty: (await this.deps.workspaces.status(dir).catch(() => 0)) > 0,
      removableAt: new Date(this.deps.cleaner.removableAt(ticket)).toISOString(),
    }
  }

  // ── Live state ──────────────────────────────────────────────────────────

  async #volumes(): Promise<DiskVolume[]> {
    const { dataDir, toolsDir } = this.deps.config
    const volumes: DiskVolume[] = []
    const data = await volumeUsage(dataDir).catch(() => undefined)
    if (data) volumes.push({ role: 'data', path: dataDir, ...data })
    // The tools have their own volume when one is mounted on `DATA_DIR/tools`.
    const [dataDev, toolsDev] = await Promise.all([
      stat(dataDir).then(
        (s) => s.dev,
        () => undefined,
      ),
      stat(toolsDir).then(
        (s) => s.dev,
        () => undefined,
      ),
    ])
    if (toolsDev !== undefined && toolsDev !== dataDev) {
      const tools = await volumeUsage(toolsDir).catch(() => undefined)
      if (tools) volumes.push({ role: 'tools', path: toolsDir, ...tools })
    }
    return volumes
  }

  #activity(): SystemActivity {
    const runs = this.deps.runs.list({ status: ['queued', 'running', 'waiting_input'] })
    const count = (status: string) => runs.filter((r) => r.status === status).length
    const previews = this.deps.previews.list().filter((p) => p.status !== 'stopped')
    return {
      runs: {
        running: count('running'),
        queued: count('queued'),
        waitingInput: count('waiting_input'),
        parallelism: this.deps.settings.instance().parallelism,
      },
      chatSessions: this.deps.chat.openSessions(),
      previews: previews.length,
      browser: this.deps.browser.stats(),
      forgePolling: this.deps.forge.pollStatus(),
      automations: this.deps.automations.pollStatus(),
      cleanup: this.deps.cleaner.status(),
      users: this.#userActivity(runs, previews),
    }
  }

  /** Activity grouped by the owner of the project, for every user with projects or activity. */
  #userActivity(
    runs: { projectId: string; status: string }[],
    previews: { projectId: string }[],
  ): UserActivity[] {
    const names = this.#userNames()
    const owners = new Map<string, string>()
    const ownerOf = (projectId: string) => {
      let owner = owners.get(projectId)
      if (owner === undefined) {
        owner = this.deps.projects.ownerOf(projectId) ?? DEFAULT_USER_ID
        owners.set(projectId, owner)
      }
      return owner
    }
    const totals = this.deps.usage.runCountsByOwner()
    const users = new Map<string, UserActivity>()
    const of = (userId: string) => {
      let user = users.get(userId)
      if (!user) {
        user = {
          userId,
          name: names.get(userId) ?? userId,
          running: 0,
          queued: 0,
          waitingInput: 0,
          previews: 0,
          chatSessions: 0,
          totalRuns: totals.get(userId) ?? 0,
        }
        users.set(userId, user)
      }
      return user
    }
    for (const project of this.deps.projects.list()) of(ownerOf(project.id))
    for (const run of runs) {
      const user = of(ownerOf(run.projectId))
      if (run.status === 'running') user.running++
      else if (run.status === 'queued') user.queued++
      else if (run.status === 'waiting_input') user.waitingInput++
    }
    for (const preview of previews) of(ownerOf(preview.projectId)).previews++
    for (const projectId of this.deps.chat.openSessionProjects()) {
      of(ownerOf(projectId)).chatSessions++
    }
    return [...users.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  #tools(): SystemTool[] {
    return [
      ...this.deps.harnesses.list().map((h) => ({
        key: `harness:${h.id}`,
        kind: 'harness' as const,
        id: h.id,
        status: h.status,
        version: h.version,
        targetVersion: h.targetVersion,
        system: false,
        sizeBytes: h.sizeBytes,
      })),
      ...this.deps.clis.list().map((c) => ({
        key: `forgeCli:${c.forge}`,
        kind: 'forgeCli' as const,
        id: c.forge,
        status: c.status,
        version: c.version,
        targetVersion: c.targetVersion,
        system: c.system,
        sizeBytes: c.sizeBytes,
      })),
      ...this.deps.devTools.list().map((d) => ({
        key: `devTool:${d.id}`,
        kind: 'devTool' as const,
        id: d.id,
        status: d.status,
        version: d.version,
        targetVersion: d.targetVersion,
        system: d.system,
        sizeBytes: d.sizeBytes,
      })),
    ]
  }

  async #server(): Promise<ServerInfo> {
    const { config } = this.deps
    const memory = process.memoryUsage()
    const build = await this.#build
    const db = await Promise.all(
      ['', '-wal', '-shm'].map((suffix) => fileSize(`${config.dbFile}${suffix}`)),
    )
    return {
      version: VERSION,
      commit: build.commit,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      docker: existsSync('/.dockerenv'),
      startedAt: this.#startedAt,
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      memTotalBytes: totalmem(),
      memFreeBytes: freemem(),
      cpus: cpus().length,
      loadAvg: loadavg(),
      dataDir: config.dataDir,
      toolsDir: config.toolsDir,
      dbBytes: db.reduce((sum, n) => sum + n, 0),
      migration: build.migration,
      internalUrl: config.internalUrl,
    }
  }

  /** Commit (from the image, else the git checkout in development) and last migration. */
  async #readBuild(): Promise<{ commit?: string; migration?: string }> {
    const commit =
      process.env.KANBRIGADE_COMMIT?.slice(0, 7) ||
      (await tryExec('git', ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5_000 }))?.trim() ||
      undefined
    const journal = await readFile(
      join(this.deps.config.migrationsDir, 'meta', '_journal.json'),
      'utf8',
    ).catch(() => undefined)
    const entries = journal
      ? ((JSON.parse(journal) as { entries?: { tag: string }[] }).entries ?? [])
      : []
    return { commit, migration: entries.at(-1)?.tag }
  }
}
