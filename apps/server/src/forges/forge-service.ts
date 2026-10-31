import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  aggregateCi,
  CreateRepositoryBody,
  FORGE_CLIS,
  prNumber,
  type ForgeCliState,
  type ForgeKind,
  type ForgeRepositories,
  type ForgeTokenStatus,
  type Project,
  type Settings,
  type Ticket,
  type TicketForgeStatus,
} from '@kanbrigade/shared'
import { and, eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import { ticketForge } from '../db/schema.js'
import type { EventBus } from '../events/event-bus.js'
import { HttpError } from '../lib/http-error.js'
import { secretToken } from '../lib/ids.js'
import type { ProjectService } from '../projects/project-service.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import { apkCandidates, apkDownloadPath, extractApk } from './apk.js'
import {
  cliInstalled,
  forgeCliToken,
  forgetCliTokens,
  githubCredentials,
  gitlabCredentials,
} from './credentials.js'
import {
  ForgeError,
  parseRepoUrl,
  resolveRepoTarget,
  type ForgeClient,
  type PullRequestInfo,
  type RepoTarget,
} from './forge-client.js'
import { GitHubClient, githubLogin } from './github.js'
import { GitLabClient, gitlabLogin } from './gitlab.js'
import {
  createGithubRepository,
  createGitlabRepository,
  listGithubRepositories,
  listGitlabRepositories,
  type RepositoryInfo,
} from './repositories.js'

type Row = typeof ticketForge.$inferSelect

/** Ouvre un client pour un dépôt ; remplacé par un faux dans les tests. */
export type ForgeConnector = (target: RepoTarget, settings: Settings) => Promise<ForgeClient>

/** Artefacts ouverts au plus par vérification, pour ne pas saturer la forge. */
const MAX_DOWNLOADS_PER_CHECK = 3
/** Premier passage peu après le démarrage. */
const FIRST_POLL_MS = 15_000

const connectForge: ForgeConnector = async (target, settings) => {
  if (target.forge === 'github') {
    const credentials = await githubCredentials(settings)
    if (!credentials) {
      throw new ForgeError('Aucun jeton GitHub : Réglages › Forges et CI, ou `gh auth login`')
    }
    return new GitHubClient(target, credentials.token)
  }
  const host = gitlabHost(settings, target.host)
  const credentials = await gitlabCredentials(settings, new URL(host).host)
  if (!credentials) {
    throw new ForgeError('Aucun jeton GitLab : Réglages › Forges et CI, ou `glab auth login`')
  }
  return new GitLabClient(target, credentials.token, host)
}

/** Instance GitLab des réglages, sinon gitlab.com. */
export function gitlabInstance(settings: Pick<Settings, 'gitlabUrl'>): string {
  return URL.canParse(settings.gitlabUrl) ? settings.gitlabUrl : 'https://gitlab.com'
}

/** L'instance des réglages si c'est celle du dépôt (elle peut préciser port ou préfixe). */
function gitlabHost(settings: Pick<Settings, 'gitlabUrl'>, repoHost: string): string {
  return URL.canParse(settings.gitlabUrl) && new URL(settings.gitlabUrl).hostname === repoHost
    ? settings.gitlabUrl
    : `https://${repoHost}`
}

/**
 * Suivi des PR/MR par l'API des forges, par interrogation régulière : un serveur
 * self-hosted n'est souvent pas joignable par des webhooks. Pour chaque ticket en Dev
 * ou en Review, retrouve la PR (URL du ticket ou branche), l'état de la CI et l'APK
 * produit par la CI, que la plateforme sert elle-même.
 */
export class ForgeService {
  readonly #inflight = new Map<string, Promise<TicketForgeStatus | undefined>>()
  #timer?: NodeJS.Timeout
  #polling?: Promise<void>
  #closing = false

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly projects: ProjectService,
    private readonly tickets: TicketService,
    private readonly settings: SettingsService,
    private readonly apksDir: string,
    private readonly log: FastifyBaseLogger,
    private readonly connect: ForgeConnector = connectForge,
  ) {
    events.subscribe((event) => {
      if (event.type === 'pr.created') {
        void this.refresh(event.projectId, event.ticketId).catch(() => undefined)
      }
      if (event.type === 'ticket.deleted') void this.#forget(event.projectId, event.ticketId)
      // Les lignes de suivi partent avec le projet (cascade) ; restent les APK.
      if (event.type === 'project.deleted') {
        void rm(join(this.apksDir, event.projectId), { recursive: true, force: true })
      }
    })
  }

  start() {
    this.#schedule(FIRST_POLL_MS)
  }

  async stop() {
    this.#closing = true
    clearTimeout(this.#timer)
    await this.#polling
    await Promise.allSettled(this.#inflight.values())
  }

  list(projectId?: string): TicketForgeStatus[] {
    return this.db
      .select()
      .from(ticketForge)
      .where(projectId ? eq(ticketForge.projectId, projectId) : undefined)
      .all()
      .map(toStatus)
  }

  get(projectId: string, ticketId: number): TicketForgeStatus | undefined {
    const row = this.#row(projectId, ticketId)
    return row && toStatus(row)
  }

  /** Vérifie tout de suite la PR d'un ticket (un seul appel à la fois par ticket). */
  refresh(projectId: string, ticketId: number): Promise<TicketForgeStatus | undefined> {
    const key = `${projectId}:${ticketId}`
    let pending = this.#inflight.get(key)
    if (!pending) {
      pending = this.#check(projectId, ticketId).finally(() => this.#inflight.delete(key))
      this.#inflight.set(key, pending)
    }
    return pending
  }

  /** Fichier de l'APK derrière un lien de téléchargement. */
  apkFile(token: string): { path: string; fileName: string } | undefined {
    const row = this.db.select().from(ticketForge).where(eq(ticketForge.apkToken, token)).get()
    return row?.apk
      ? { path: join(this.apksDir, row.apk.file), fileName: row.apk.fileName }
      : undefined
  }

  /** Une ligne pour les agents (outil MCP `get_ticket`). */
  summary(projectId: string, ticketId: number): string | undefined {
    const status = this.get(projectId, ticketId)
    if (!status) return undefined
    const state = { open: 'ouverte', merged: 'fusionnée', closed: 'fermée' }[status.state]
    const failed = status.checks.filter((c) => c.state === 'failure').map((c) => c.name)
    const ci = {
      none: 'pas de CI',
      pending: 'en cours',
      success: 'réussie',
      failure: `échouée (${failed.join(', ')})`,
    }[status.ci]
    return `PR #${status.number} ${state} · CI ${ci}`
  }

  /** Crée le dépôt sur la forge (avec un README pour qu'il soit clonable), puis son projet. */
  async createRepository(input: CreateRepositoryBody): Promise<Project> {
    const body = CreateRepositoryBody.parse(input)
    // Vérifié avant de créer le dépôt, pour ne pas laisser un dépôt orphelin.
    this.projects.availableId(body.name)
    const settings = this.settings.get()
    const repo = await (async () => {
      if (body.forge === 'github') {
        const credentials = await githubCredentials(settings)
        if (!credentials) throw new ForgeError('Aucun jeton GitHub : Réglages › Forges et CI')
        return createGithubRepository(credentials.token, body)
      }
      const host = URL.canParse(settings.gitlabUrl) ? settings.gitlabUrl : 'https://gitlab.com'
      const credentials = await gitlabCredentials(settings, new URL(host).host)
      if (!credentials) throw new ForgeError('Aucun jeton GitLab : Réglages › Forges et CI')
      return createGitlabRepository(host, credentials.token, body)
    })().catch((error: unknown) => {
      this.log.warn({ err: error, repo: body.name }, 'repository creation failed')
      throw new HttpError(422, creationError(error))
    })
    this.log.info({ url: repo.webUrl }, 'repository created')
    // Tous les réglages du projet suivent ; `CreateProjectBody` écarte ceux du dépôt (forge, visibilité…).
    return this.projects.create({
      ...body,
      repoUrl: repo.repoUrl,
      defaultBranch: repo.defaultBranch,
    })
  }

  /** Dépôts lisibles avec les jetons des forges, les plus récemment actifs d'abord. */
  async listRepositories(): Promise<ForgeRepositories> {
    const settings = this.settings.get()
    const gitlabUrl = gitlabInstance(settings)
    const sources: [ForgeKind, () => Promise<RepositoryInfo[] | undefined>][] = [
      [
        'github',
        async () => {
          const credentials = await githubCredentials(settings)
          return credentials && listGithubRepositories(credentials.token)
        },
      ],
      [
        'gitlab',
        async () => {
          const credentials = await gitlabCredentials(settings, new URL(gitlabUrl).host)
          return credentials && listGitlabRepositories(gitlabUrl, credentials.token)
        },
      ],
    ]
    const errors: ForgeRepositories['errors'] = []
    const lists = await Promise.all(
      sources.map(([forge, list]) =>
        list().catch((error: unknown) => {
          this.log.warn({ err: error, forge }, 'repository listing failed')
          errors.push({ forge, error: describe(error) })
          return undefined
        }),
      ),
    )
    const projects = new Map(this.projects.list().map((p) => [repoKey(p.repoUrl), p.id]))
    const repositories = lists
      .flatMap((list) => list ?? [])
      .map((repo) => ({ ...repo, projectId: projects.get(repoKey(repo.repoUrl)) }))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    return { repositories, errors }
  }

  /** `force` : relit les jetons de `gh`/`glab` au lieu de ceux gardés quelques minutes. */
  async tokenStatus(force = false): Promise<ForgeTokenStatus[]> {
    if (force) forgetCliTokens()
    const settings = this.settings.get()
    const check = async (
      forge: ForgeKind,
      host: string,
      credentials: { token: string; source: ForgeTokenStatus['source'] } | undefined,
      login: (token: string) => Promise<string>,
    ): Promise<ForgeTokenStatus> => {
      const cli: ForgeCliState = !(await cliInstalled(FORGE_CLIS[forge].command))
        ? 'absent'
        : (await forgeCliToken(forge, host))
          ? 'connected'
          : 'disconnected'
      const base = { forge, cli, cliHost: host }
      if (!credentials) return { ...base, ok: false, error: 'Aucun jeton' }
      try {
        return {
          ...base,
          source: credentials.source,
          ok: true,
          login: await login(credentials.token),
        }
      } catch (error) {
        return { ...base, source: credentials.source, ok: false, error: describe(error) }
      }
    }
    const gitlabUrl = gitlabInstance(settings)
    const gitlabHost = new URL(gitlabUrl).host
    return Promise.all([
      check('github', 'github.com', await githubCredentials(settings), githubLogin),
      check('gitlab', gitlabHost, await gitlabCredentials(settings, gitlabHost), (token) =>
        gitlabLogin(gitlabUrl, token),
      ),
    ])
  }

  // ── Interrogation régulière ─────────────────────────────────────────────

  #schedule(delayMs: number) {
    if (this.#closing) return
    this.#timer = setTimeout(() => {
      this.#polling = this.#pollAll()
        .catch((error) => this.log.warn({ err: error }, 'forge polling failed'))
        .finally(() => {
          this.#polling = undefined
          this.#schedule(this.settings.get().ciPollMinutes * 60_000)
        })
    }, delayMs)
    this.#timer.unref()
  }

  async #pollAll() {
    for (const project of this.projects.list()) {
      if (project.status !== 'ready') continue
      const tickets = await this.tickets.list(project.id).catch(() => [])
      for (const ticket of tickets) {
        if (this.#closing) return
        if (!this.#shouldPoll(project.id, ticket)) continue
        await this.refresh(project.id, ticket.id).catch((error) =>
          this.log.warn(
            { err: error, project: project.id, ticket: ticket.id },
            'pull request polling failed',
          ),
        )
      }
    }
  }

  /** Une PR fusionnée ou fermée n'est plus interrogée (sauf actualisation manuelle). */
  #shouldPoll(projectId: string, ticket: Ticket): boolean {
    const row = this.#row(projectId, ticket.id)
    if (row && row.state !== 'open' && row.number === prNumber(ticket.prUrl)) return false
    if (ticket.prUrl) return true
    return Boolean(ticket.branch) && (ticket.status === 'dev' || ticket.status === 'review')
  }

  // ── Vérification d'un ticket ────────────────────────────────────────────

  async #check(projectId: string, ticketId: number): Promise<TicketForgeStatus | undefined> {
    const project = this.projects.get(projectId)
    const ticket = await this.tickets.get(projectId, ticketId)
    const settings = this.settings.get()
    const previous = this.#row(projectId, ticketId)
    const target = resolveRepoTarget(project, {
      gitlabUrl: settings.gitlabUrl,
      prUrl: ticket.prUrl,
    })
    if (!target) return previous && toStatus(previous)

    const known = prNumber(ticket.prUrl)
    let pr: PullRequestInfo | undefined
    let next: Row
    let newApk = false
    try {
      const client = await this.connect(target, settings)
      pr = known
        ? await client.getPullRequest(known)
        : ticket.branch
          ? await client.findPullRequest(ticket.branch)
          : undefined
      if (!pr) return previous && toStatus(previous)

      const checks = await client.checks(pr)
      const ci = aggregateCi(checks)
      const sameCommit = previous?.headSha === pr.headSha
      let scanned = sameCommit ? previous.scannedArtifacts : []
      let apk = previous?.apk ?? null
      let apkToken = previous?.apkToken ?? null
      // Les artefacts n'existent qu'une fois les jobs terminés.
      if (
        pr.state === 'open' &&
        (ci === 'success' || ci === 'failure') &&
        apk?.sha !== pr.headSha
      ) {
        const found = await this.#findApk(client, pr, scanned)
        scanned = found.scanned
        if (found.apk) {
          if (apk) await rm(join(this.apksDir, apk.file), { force: true })
          apkToken = secretToken()
          const file = join(projectId, `${ticketId}-${apkToken}.apk`)
          await mkdir(join(this.apksDir, projectId), { recursive: true })
          await writeFile(join(this.apksDir, file), found.apk.data)
          apk = {
            fileName: found.apk.fileName,
            size: found.apk.data.byteLength,
            sha: pr.headSha,
            file,
            readyAt: new Date().toISOString(),
          }
          newApk = true
        }
      }
      next = {
        projectId,
        ticketId,
        url: pr.url,
        number: pr.number,
        state: pr.state,
        draft: pr.draft,
        title: pr.title,
        headSha: pr.headSha,
        ci,
        checks,
        apkToken,
        apk,
        scannedArtifacts: scanned,
        ciFailedSha: previous?.ciFailedSha ?? null,
        error: null,
        checkedAt: new Date().toISOString(),
      }
    } catch (error) {
      this.log.warn({ err: error, project: projectId, ticket: ticketId }, 'forge API call failed')
      if (!previous && !known) throw error
      next = {
        ...(previous ?? emptyRow(projectId, ticketId, ticket.prUrl!, known!)),
        error: describe(error),
        checkedAt: new Date().toISOString(),
      }
    }

    // La PR trouvée par sa branche est rattachée au ticket.
    if (pr && !ticket.prUrl) {
      await this.tickets.update(projectId, ticketId, { prUrl: pr.url })
      this.events.publish({ type: 'pr.created', projectId, ticketId, url: pr.url })
    }

    const ciFailed = next.ci === 'failure' && next.headSha && next.ciFailedSha !== next.headSha
    if (ciFailed) next.ciFailedSha = next.headSha
    this.#save(next)
    const status = toStatus(next)

    if (!previous || changed(toStatus(previous), status)) {
      this.events.publish({ type: 'forge.updated', status })
    }
    if (ciFailed) {
      this.events.publish({
        type: 'ci.failed',
        projectId,
        ticketId,
        ticketTitle: ticket.title,
        url: next.url,
        checks: next.checks.filter((c) => c.state === 'failure').map((c) => c.name),
      })
    }
    if (newApk && status.apk) {
      this.events.publish({
        type: 'apk.ready',
        projectId,
        ticketId,
        ticketTitle: ticket.title,
        downloadPath: status.apk.downloadPath,
      })
    }
    if (next.state === 'merged' && previous?.state !== 'merged') {
      this.events.publish({
        type: 'pr.merged',
        projectId,
        ticketId,
        ticketTitle: ticket.title,
        url: next.url,
      })
      await this.#moveToDone(projectId, ticket)
    }
    return status
  }

  async #findApk(
    client: ForgeClient,
    pr: PullRequestInfo,
    scanned: string[],
  ): Promise<{ apk?: { fileName: string; data: Uint8Array }; scanned: string[] }> {
    const candidates = apkCandidates(await client.artifacts(pr))
      .filter((a) => !scanned.includes(a.id))
      .slice(0, MAX_DOWNLOADS_PER_CHECK)
    for (const artifact of candidates) {
      try {
        const apk = extractApk(await client.downloadArtifact(artifact))
        if (apk) return { apk, scanned }
      } catch (error) {
        this.log.warn({ err: error, artifact: artifact.name }, 'unreadable artifact')
      }
      scanned = [...scanned, artifact.id]
    }
    return { scanned }
  }

  /** Une PR fusionnée termine le ticket. */
  async #moveToDone(projectId: string, ticket: Ticket) {
    if (ticket.status === 'done') return
    const done = (await this.tickets.list(projectId)).filter((t) => t.status === 'done')
    const position = Math.max(0, ...done.map((t) => t.position)) + 1
    await this.tickets.update(projectId, ticket.id, { status: 'done', position })
  }

  #row(projectId: string, ticketId: number): Row | undefined {
    return this.db
      .select()
      .from(ticketForge)
      .where(and(eq(ticketForge.projectId, projectId), eq(ticketForge.ticketId, ticketId)))
      .get()
  }

  #save(row: Row) {
    this.db
      .insert(ticketForge)
      .values(row)
      .onConflictDoUpdate({ target: [ticketForge.projectId, ticketForge.ticketId], set: row })
      .run()
  }

  async #forget(projectId: string, ticketId: number) {
    const row = this.#row(projectId, ticketId)
    if (!row) return
    this.db
      .delete(ticketForge)
      .where(and(eq(ticketForge.projectId, projectId), eq(ticketForge.ticketId, ticketId)))
      .run()
    if (row.apk) await rm(join(this.apksDir, row.apk.file), { force: true })
  }
}

function emptyRow(projectId: string, ticketId: number, url: string, number: number): Row {
  return {
    projectId,
    ticketId,
    url,
    number,
    state: 'open',
    draft: false,
    title: null,
    headSha: null,
    ci: 'none',
    checks: [],
    apkToken: null,
    apk: null,
    scannedArtifacts: [],
    ciFailedSha: null,
    error: null,
    checkedAt: new Date().toISOString(),
  }
}

function toStatus(row: Row): TicketForgeStatus {
  return {
    projectId: row.projectId,
    ticketId: row.ticketId,
    url: row.url,
    number: row.number,
    state: row.state,
    draft: row.draft,
    title: row.title ?? undefined,
    headSha: row.headSha ?? undefined,
    ci: row.ci,
    checks: row.checks,
    apk:
      row.apk && row.apkToken
        ? {
            fileName: row.apk.fileName,
            size: row.apk.size,
            sha: row.apk.sha,
            downloadPath: apkDownloadPath(row.apkToken, row.apk.fileName),
            readyAt: row.apk.readyAt,
          }
        : undefined,
    checkedAt: row.checkedAt,
    error: row.error ?? undefined,
  }
}

/** Même dépôt quelle que soit la forme de l'URL : SSH ou HTTPS, avec ou sans `.git`. */
function repoKey(url: string): string {
  const repo = parseRepoUrl(url)
  return repo ? `${repo.host}/${repo.path.toLowerCase()}` : url
}

/** Changement visible, en ignorant l'heure de la vérification. */
function changed(a: TicketForgeStatus, b: TicketForgeStatus): boolean {
  return JSON.stringify({ ...a, checkedAt: '' }) !== JSON.stringify({ ...b, checkedAt: '' })
}

/** Motif du refus de la forge : nom déjà pris, droits insuffisants sur le groupe… */
function creationError(error: unknown): string {
  if (error instanceof ForgeError) return error.message
  const e = error as {
    status?: number
    response?: { data?: { message?: string; errors?: { message?: string }[] } }
    cause?: { description?: unknown; response?: { status?: number } }
  }
  const status = e.status ?? e.cause?.response?.status
  if (status === 401 || status === 403) return describe(error)
  if (status === 404) return 'Organisation ou groupe introuvable avec ce jeton (404)'
  const description = e.cause?.description
  const detail =
    e.response?.data?.errors?.find((x) => x.message)?.message ??
    (typeof description === 'string'
      ? description
      : description && typeof description === 'object'
        ? Object.entries(description)
            .map(([field, messages]) => `${field} ${[messages].flat().join(', ')}`)
            .join(' ; ')
        : undefined) ??
    e.response?.data?.message
  return `La forge a refusé la création du dépôt : ${detail ?? describe(error)}`
}

/** Message d'erreur lisible (les erreurs HTTP d'Octokit et de gitbeaker sont verbeuses). */
function describe(error: unknown): string {
  const status =
    (error as { status?: number }).status ??
    (error as { cause?: { response?: { status?: number } } }).cause?.response?.status
  if (status === 401) return 'Jeton refusé par la forge (401)'
  if (status === 403) return 'Accès refusé : vérifiez les droits du jeton (403)'
  if (status === 404) return 'PR ou dépôt introuvable avec ce jeton (404)'
  return (error as Error).message?.split('\n')[0] ?? String(error)
}
