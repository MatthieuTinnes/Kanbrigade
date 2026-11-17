import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { delimiter, join } from 'node:path'
import fastifyStatic from '@fastify/static'
import {
  DEV_TOOLS,
  type Preview,
  type PreviewClientMessage,
  type Project,
  type Ticket,
  type TicketId,
} from '@kanbrigade/shared'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import { agentEnv, inheritedEnv } from '../agents/agent-env.js'
import type { PackageManager } from '../agents/package-manager.js'
import type { BrowserService } from '../browser/browser-service.js'
import type { BrowserTab, TabViewer } from '../browser/browser-tab.js'
import type { DevToolService } from '../dev-tools/dev-tool-service.js'
import type { EventBus } from '../events/event-bus.js'
import { conflict, notFound } from '../lib/http-error.js'
import type { ProjectService } from '../projects/project-service.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { TicketService } from '../tickets/ticket-service.js'
import { writePreviewFiles } from './preview-files.js'
import { checkPreview, planPreview, previewDir } from './presets.js'

/** Previews running at once; starting one more stops the one left alone the longest. */
const MAX_PREVIEWS = 3
/** A preview nobody watches stops after this long. */
const IDLE_MS = 30 * 60_000
/** Time the app's server has to open its port once its command runs. */
const READY_TIMEOUT_MS = 3 * 60_000
const LOG_LIMIT = 200_000
const STOP_GRACE_MS = 5_000

/** First local addresses the app's server prints (`Local: http://localhost:5173/`). */
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})/g
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

interface Running {
  preview: Preview
  abort: AbortController
  logs: string
  process?: ChildProcess
  server?: FastifyInstance
  tab?: Promise<BrowserTab>
  viewer?: TabViewer
  /** Last viewport of the viewer, replayed when the tab opens. */
  viewport?: Extract<PreviewClientMessage, { type: 'viewport' }>
  lastActive: number
}

export interface PreviewViewer {
  handle(message: PreviewClientMessage): Promise<void>
  detach(): void
}

/**
 * Previews of the tickets: the app runs from the ticket's worktree, on a local port of the
 * server, and the server's browser shows it (`BrowserService`). Nothing is exposed: the viewer
 * receives the browser's screen over its WebSocket. In memory only: a restart stops them.
 */
export class PreviewService {
  readonly #running = new Map<string, Running>()
  readonly #sweep: NodeJS.Timeout

  constructor(
    private readonly projects: Pick<ProjectService, 'get'>,
    private readonly tickets: Pick<TicketService, 'get' | 'update'>,
    private readonly workspaces: Pick<Workspaces, 'ensureWorktree' | 'worktreeDir'>,
    private readonly devTools: Pick<
      DevToolService,
      'ensure' | 'ready' | 'get' | 'installVersions' | 'packageManager' | 'androidSdk'
    >,
    private readonly browser: Pick<BrowserService, 'openTab'>,
    private readonly events: EventBus,
    /** Kanbrigade's folder for the previews (Python virtualenvs). */
    private readonly previewsDir: string,
    /** Kanbrigade's port, never taken for the app's. */
    private readonly serverPort: number,
    private readonly log: FastifyBaseLogger,
    /** Variables of the project owner's accounts (HOME, git credentials). */
    private readonly envOf: (projectId: string) => Record<string, string> = () => ({}),
  ) {
    this.#sweep = setInterval(() => this.#stopIdle(), 60_000).unref()
    events.subscribe((event) => {
      // `doneAt`: the ticket is in the end column of its workflow.
      if (event.type === 'ticket.updated' && event.ticket.doneAt) {
        void this.stop(event.projectId, event.ticket.id)
      } else if (event.type === 'ticket.deleted') {
        void this.stop(event.projectId, event.ticketId)
      } else if (event.type === 'project.deleted') {
        void this.#removeProject(event.projectId)
      }
    })
  }

  list(): Preview[] {
    return [...this.#running.values()].map((r) => r.preview)
  }

  get(projectId: string, ticketId: TicketId): Preview {
    return this.#running.get(key(projectId, ticketId))?.preview ?? stopped(projectId, ticketId)
  }

  /** Starts the ticket's app in the background; the status follows through `preview.updated`. */
  async start(projectId: string, ticketId: TicketId): Promise<Preview> {
    const existing = this.#running.get(key(projectId, ticketId))
    if (existing && existing.preview.status !== 'error') return existing.preview
    if (existing) await this.#stop(existing)

    const project = this.projects.get(projectId)
    if (project.status !== 'ready') throw conflict('Le dépôt n’est pas encore cloné')
    const ticket = await this.tickets.get(projectId, ticketId)
    // A misconfigured preview answers a 422 right away when the worktree is already there.
    const worktree = this.workspaces.worktreeDir(projectId, ticket)
    if (existsSync(worktree)) checkPreview(project.preview, worktree)
    await this.#makeRoom()

    const running: Running = {
      preview: {
        projectId,
        ticketId,
        status: 'installing',
        startedAt: new Date().toISOString(),
      },
      abort: new AbortController(),
      logs: '',
      lastActive: Date.now(),
    }
    this.#running.set(key(projectId, ticketId), running)
    this.#publish(running)
    void this.#run(running, project, ticket)
    return running.preview
  }

  async stop(projectId: string, ticketId: TicketId): Promise<Preview> {
    const running = this.#running.get(key(projectId, ticketId))
    if (running) await this.#stop(running)
    return stopped(projectId, ticketId)
  }

  /** Tickets of the project that have a state folder (Python virtualenv). */
  async stateTickets(projectId: string): Promise<TicketId[]> {
    const dir = join(this.previewsDir, projectId)
    if (!existsSync(dir)) return []
    return (await readdir(dir)).flatMap((name) => {
      const match = /^ticket-(\d+)$/.exec(name)
      return match ? [Number(match[1])] : []
    })
  }

  /** Stops the ticket's preview and erases its state folder. */
  async removeState(projectId: string, ticketId: TicketId): Promise<void> {
    await this.stop(projectId, ticketId)
    await rm(this.#stateDir(projectId, ticketId), { recursive: true, force: true })
  }

  /**
   * Gives the preview to this viewer (the previous one is closed): the output of its commands,
   * then the browser's screen once the app answers.
   */
  attach(projectId: string, ticketId: TicketId, viewer: TabViewer): PreviewViewer {
    const running = this.#running.get(key(projectId, ticketId))
    if (!running) throw notFound('Prévisualisation')
    running.viewer?.close('Prévisualisation ouverte dans un autre onglet', true)
    running.viewer = viewer
    running.lastActive = Date.now()
    viewer.send({ type: 'preview', preview: running.preview })
    if (running.logs) viewer.send({ type: 'log', text: running.logs })
    if (running.preview.status === 'running') void this.#showTab(running)
    return {
      handle: async (message) => {
        running.lastActive = Date.now()
        if (message.type === 'viewport') running.viewport = message
        const tab = await running.tab?.catch(() => undefined)
        if (tab && running.viewer === viewer) await tab.handle(message)
      },
      detach: () => {
        if (running.viewer !== viewer) return
        running.viewer = undefined
        running.lastActive = Date.now()
        void running.tab?.then((tab) => tab.detach(viewer)).catch(() => {})
      },
    }
  }

  async shutdown() {
    clearInterval(this.#sweep)
    await Promise.all([...this.#running.values()].map((r) => this.#stop(r)))
  }

  async #run(running: Running, project: Project, ticket: Ticket) {
    const { signal } = running.abort
    try {
      const { dir: worktree, branch } = await this.workspaces.ensureWorktree(project, ticket)
      if (ticket.branch !== branch) await this.tickets.update(project.id, ticket.id, { branch })
      await this.#writeFiles(running, project, worktree)
      const stateDir = this.#stateDir(project.id, ticket.id)
      await mkdir(stateDir, { recursive: true })
      let packageManager: PackageManager | undefined
      if (project.mise) {
        this.#output(running, '$ mise install\n')
        if (!(await this.devTools.ensure('mise'))) {
          throw new Error(`Installation de mise impossible : ${this.devTools.get('mise').error}`)
        }
        packageManager = await this.devTools.packageManager(previewDir(project.preview, worktree))
        await this.devTools.installVersions(worktree, signal, packageManager)
      }
      const env = this.#env(project, packageManager)
      const plan = await planPreview(project.preview, worktree, stateDir, env)
      this.#update(running, { type: plan.type })

      let port: number
      if (plan.type === 'static') {
        this.#update(running, { status: 'starting' })
        const server = await serveStatic(plan.dir)
        // Stopped while it started: nothing else would close it.
        if (signal.aborted) return void (await server.close())
        running.server = server
        port = (server.server.address() as { port: number }).port
        this.#output(
          running,
          `Fichiers de ${project.preview.root || 'la racine du dépôt'} servis par Kanbrigade\n`,
        )
      } else {
        const wanted = plan.port ?? (await freePort(this.serverPort))
        const appEnv = {
          ...env,
          ...plan.env,
          PATH: [...plan.path, env.PATH].join(delimiter),
          PORT: String(wanted),
        }
        if (plan.install) await this.#exec(running, plan.install, plan.dir, appEnv)
        this.#update(running, { status: 'starting' })
        running.process = this.#spawn(running, plan.command!, plan.dir, appEnv)
        port = await this.#waitForServer(running, wanted, plan.port !== undefined)
      }
      if (signal.aborted) return
      this.#update(running, { status: 'running', url: `http://localhost:${port}/` })
      if (running.viewer) void this.#showTab(running)
    } catch (error) {
      if (signal.aborted) return
      this.log.warn({ err: error, preview: key(project.id, ticket.id) }, 'preview failed')
      this.#update(running, { status: 'error', error: (error as Error).message })
      killGroup(running.process)
      await running.server?.close()
    }
  }

  /** The project's preview files (`.env`…), before any command; the log says which ones. */
  async #writeFiles(running: Running, project: Project, worktree: string) {
    const { written, skipped } = await writePreviewFiles(worktree, project.preview.files)
    for (const path of written) this.#output(running, `Fichier ${path} écrit par Kanbrigade\n`)
    for (const { path, reason } of skipped) {
      this.#output(running, `Fichier ${path} non écrit : ${reason}\n`)
    }
  }

  /** Opens the app in the browser (once), and shows it to the viewer. */
  async #showTab(running: Running) {
    const viewer = running.viewer
    if (!viewer || !running.preview.url) return
    if (!running.tab) {
      if (!this.devTools.ready('chromium')) {
        viewer.send({ type: 'log', text: `Installation de ${DEV_TOOLS.chromium.name}…\n` })
      }
      running.tab = this.browser.openTab(running.preview.url)
      running.tab.catch(() => (running.tab = undefined))
    }
    try {
      const tab = await running.tab
      if (running.viewer !== viewer || !this.#running.has(key(running.preview))) return
      tab.attach(viewer)
      if (running.viewport) await tab.handle(running.viewport)
    } catch (error) {
      viewer.send({
        type: 'unavailable',
        message: `Navigateur du serveur indisponible : ${(error as Error).message}`,
      })
    }
  }

  /** Environment of the agents (mise shims, Android SDK), without Kanbrigade's variables. */
  #env(
    project: Project,
    packageManager?: PackageManager,
  ): Record<string, string> & { PATH: string } {
    // The agents' list: none of Kanbrigade's own variables (`NODE_ENV=production` would skip
    // the devDependencies, `PORT` would move the app).
    const base = inheritedEnv()
    const tools = agentEnv({
      mise: project.mise,
      android: project.android ? this.devTools.androidSdk() : undefined,
      packageManager,
    })
    return { ...base, ...tools, ...this.envOf(project.id), PATH: tools.PATH ?? '' }
  }

  /** Runs a command to its end, its output in the preview's log. */
  #exec(running: Running, command: string, cwd: string, env: Record<string, string>) {
    return new Promise<void>((resolve, reject) => {
      const child = this.#spawn(running, command, cwd, env)
      child.once('error', reject)
      child.once('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`« ${command} » a échoué (code ${code})`)),
      )
    })
  }

  /** In its own process group, so that stopping it stops what it started too. */
  #spawn(running: Running, command: string, cwd: string, env: Record<string, string>) {
    if (running.abort.signal.aborted) throw new Error('Prévisualisation arrêtée')
    this.#output(running, `$ ${command}\n`)
    const child = spawn('sh', ['-c', command], {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const onAbort = () => killGroup(child)
    running.abort.signal.addEventListener('abort', onAbort, { once: true })
    for (const stream of [child.stdout!, child.stderr!]) {
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => this.#output(running, chunk))
    }
    child.once('exit', (code, signal) => {
      running.abort.signal.removeEventListener('abort', onAbort)
      if (running.process !== child || running.abort.signal.aborted) return
      this.#output(running, `\nLe serveur s’est arrêté (${signal ?? `code ${code}`})\n`)
      if (running.preview.status === 'running') {
        this.#update(running, {
          status: 'error',
          error: 'Le serveur de l’application s’est arrêté',
        })
        void running.tab?.then((tab) => tab.close()).catch(() => {})
        running.tab = undefined
      }
    })
    return child
  }

  /**
   * Waits for the app's port: the one of the project, else `$PORT` or the first local URL the
   * server prints, which a dev server that ignores `$PORT` shows (Vite: `Local: http://…`).
   */
  async #waitForServer(running: Running, port: number, fixed: boolean): Promise<number> {
    const deadline = Date.now() + READY_TIMEOUT_MS
    const child = running.process!
    for (;;) {
      if (running.abort.signal.aborted) throw new Error('Prévisualisation arrêtée')
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `Le serveur s’est arrêté (${child.signalCode ?? `code ${child.exitCode}`}) sans ouvrir de port`,
        )
      }
      const printed = fixed ? [] : [...running.logs.matchAll(LOCAL_URL)].map((m) => Number(m[1]))
      for (const candidate of new Set([...printed, port])) {
        if (candidate !== this.serverPort && (await canConnect(candidate))) return candidate
      }
      if (Date.now() > deadline) {
        throw new Error(
          `Aucun serveur sur le port ${port} au bout de ${READY_TIMEOUT_MS / 60_000} min`,
        )
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }

  #stateDir(projectId: string, ticketId: TicketId) {
    return join(this.previewsDir, projectId, `ticket-${ticketId}`)
  }

  async #removeProject(projectId: string) {
    const previews = [...this.#running.values()].filter((r) => r.preview.projectId === projectId)
    await Promise.all(previews.map((r) => this.#stop(r)))
    await rm(join(this.previewsDir, projectId), { recursive: true, force: true }).catch((error) =>
      this.log.error({ err: error, project: projectId }, 'preview folder not removed'),
    )
  }

  async #stop(running: Running) {
    const { projectId, ticketId } = running.preview
    if (this.#running.get(key(projectId, ticketId)) !== running) return
    this.#running.delete(key(projectId, ticketId))
    running.abort.abort()
    killGroup(running.process)
    running.viewer?.send({ type: 'preview', preview: stopped(projectId, ticketId) })
    running.viewer?.close('Prévisualisation arrêtée')
    running.viewer = undefined
    await Promise.all([
      running.server?.close(),
      running.tab?.then((tab) => tab.close()).catch(() => {}),
    ])
    this.events.publish({ type: 'preview.updated', preview: stopped(projectId, ticketId) })
  }

  /** Stops the previews left alone the longest, to keep room for one more. */
  async #makeRoom() {
    const byAge = [...this.#running.values()].sort((a, b) => a.lastActive - b.lastActive)
    while (byAge.length >= MAX_PREVIEWS) await this.#stop(byAge.shift()!)
  }

  #stopIdle() {
    const now = Date.now()
    for (const running of this.#running.values()) {
      if (!running.viewer && now - running.lastActive > IDLE_MS) void this.#stop(running)
    }
  }

  #output(running: Running, chunk: string) {
    const text = chunk.replace(ANSI, '')
    running.logs = (running.logs + text).slice(-LOG_LIMIT)
    running.viewer?.send({ type: 'log', text })
  }

  #update(running: Running, patch: Partial<Preview>) {
    running.preview = { ...running.preview, ...patch }
    if (patch.status && patch.status !== 'error') delete running.preview.error
    this.#publish(running)
  }

  #publish(running: Running) {
    if (this.#running.get(key(running.preview)) !== running) return
    running.viewer?.send({ type: 'preview', preview: running.preview })
    this.events.publish({ type: 'preview.updated', preview: running.preview })
  }
}

function key(projectId: string | Pick<Preview, 'projectId' | 'ticketId'>, ticketId?: number) {
  return typeof projectId === 'string'
    ? `${projectId}:${ticketId}`
    : `${projectId.projectId}:${projectId.ticketId}`
}

function stopped(projectId: string, ticketId: TicketId): Preview {
  return { projectId, ticketId, status: 'stopped' }
}

/** SIGTERM to the process group, then SIGKILL to what is left. */
function killGroup(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const pid = child.pid
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-pid, name)
    } catch {
      // Already gone.
    }
  }
  signal('SIGTERM')
  setTimeout(() => signal('SIGKILL'), STOP_GRACE_MS).unref()
}

/** The ticket's files over HTTP, revalidated at each load to show the agent's last changes. */
async function serveStatic(root: string): Promise<FastifyInstance> {
  const server = Fastify({ logger: false })
  await server.register(fastifyStatic, { root, cacheControl: false })
  server.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-cache')
  })
  await server.listen({ host: '127.0.0.1', port: 0 })
  return server
}

/** A free local port, other than Kanbrigade's. */
async function freePort(serverPort: number): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as { port: number }
        server.close(() => resolve(port))
      })
    })
    if (port !== serverPort) return port
  }
}

/**
 * Tries IPv4 and IPv6: a dev server on `localhost` may listen on `::1` only (Vite), and
 * connecting to `localhost` tries the first address only.
 */
async function canConnect(port: number): Promise<boolean> {
  const results = await Promise.all(['127.0.0.1', '::1'].map((host) => canConnectTo(host, port)))
  return results.includes(true)
}

function canConnectTo(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host })
    socket.setTimeout(1000)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
    socket.once('timeout', () => {
      socket.destroy()
      resolve(false)
    })
  })
}
