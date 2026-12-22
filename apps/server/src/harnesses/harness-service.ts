import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type AgentModel,
  type AgentModels,
  DEFAULT_USER_ID,
  type ErrorCode,
  type Harness,
  type HarnessCheck,
  HarnessId,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { Accounts } from '../accounts/accounts.js'
import { agentEnv, inheritedEnv } from '../agents/agent-env.js'
import type { TmuxSessions } from '../agents/tmux.js'
import { InstallTracker } from '../dev-tools/install-tracker.js'
import type { EventBus } from '../events/event-bus.js'
import { diskUsage } from '../lib/disk-usage.js'
import { exec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import { AcpProcess, isAuthError } from './acp-process.js'
import { HARNESS_DEFINITIONS, type HarnessDefinition } from './catalog.js'
import { HARNESS_LOCKFILES } from './lockfiles.js'
import { harnessManifest } from './manifest.js'

/** Why a harness cannot be removed. */
export type HarnessInUse = Extract<
  ErrorCode,
  'harnessUsedByRun' | 'harnessUsedByConversation' | 'harnessUsedByProject'
>

/** How long the check of a harness (login, models) is kept. */
const CHECK_TTL_MS = 3600_000
const INSTALL_TIMEOUT_MS = 15 * 60_000
/** File written at the end of a successful install: a folder without it is to be thrown away. */
const MARKER = '.kanbrigade-installed'

export interface InstalledHarness {
  definition: HarnessDefinition
  dir: string
  version: string
  sizeBytes?: number
}

/**
 * Harnesses installed on demand in `DATA_DIR/harnesses/<id>/<version>` (the volume):
 * the image ships no agent. The `current` link points to the version in use;
 * an update installs alongside then switches the link, without disturbing the running agents.
 */
export class HarnessService {
  readonly #tracker: InstallTracker<HarnessId, InstalledHarness>
  /** Checks of each user's login, by `<user>:<harness>`. */
  readonly #checks = new Map<string, { at: number; value: Promise<HarnessCheck> }>()

  constructor(
    private readonly root: string,
    private readonly events: EventBus,
    private readonly tmux: TmuxSessions,
    log: FastifyBaseLogger,
    /** Each user logs their own provider account in, in their HOME. */
    private readonly accounts: Pick<Accounts, 'env' | 'home'>,
  ) {
    this.#tracker = new InstallTracker('harness', log, (id) =>
      this.events.publish({ type: 'harness.updated', harness: this.get(id) }),
    )
  }

  /** Reloads the installs and removes the versions no longer in use. */
  async load() {
    await mkdir(this.root, { recursive: true })
    for (const id of HarnessId.options) {
      const dir = join(this.root, id)
      const current = await readlink(join(dir, 'current')).catch(() => undefined)
      if (current && existsSync(join(dir, current, MARKER))) {
        const version = (await readFile(join(dir, current, MARKER), 'utf8')).trim()
        const target = join(dir, current)
        this.#tracker.setInstalled(id, {
          definition: HARNESS_DEFINITIONS[id],
          dir: target,
          version,
          sizeBytes: await diskUsage(target),
        })
      }
      for (const entry of await readdir(dir).catch(() => [])) {
        if (entry !== 'current' && entry !== current) {
          await rm(join(dir, entry), { recursive: true, force: true })
        }
      }
    }
  }

  list(): Harness[] {
    return HarnessId.options.map((id) => this.get(id))
  }

  get(id: HarnessId): Harness {
    const { status, version, error } = this.#tracker.state(id)
    return {
      id,
      status,
      version,
      targetVersion: HARNESS_DEFINITIONS[id].version,
      sizeBytes: this.#tracker.installed(id)?.sizeBytes,
      error,
    }
  }

  installed(id: HarnessId): InstalledHarness | undefined {
    return this.#tracker.installed(id)
  }

  /** Ready harnesses, in catalog order. */
  ready(): HarnessId[] {
    return HarnessId.options.filter((id) => this.installed(id))
  }

  /** Starts the install (or the update) in the background; state follows via `harness.updated`. */
  install(id: HarnessId): Harness {
    this.#tracker.start(id, () => this.#install(id))
    return this.get(id)
  }

  async #install(id: HarnessId): Promise<InstalledHarness> {
    const definition = HARNESS_DEFINITIONS[id]
    const harnessDir = join(this.root, id)
    // The folder name changes with the packages: an update does not touch the version in use.
    const versionDir = `${definition.version}-${Date.now().toString(36)}`
    const target = join(harnessDir, versionDir)
    try {
      await mkdir(target, { recursive: true })
      // The committed lockfile: the same dependency tree everywhere, integrity checked.
      const manifest = harnessManifest(definition.packages)
      await writeFile(join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
      await writeFile(join(target, 'package-lock.json'), JSON.stringify(HARNESS_LOCKFILES[id]))
      await exec('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error', '--omit=dev'], {
        cwd: target,
        timeoutMs: INSTALL_TIMEOUT_MS,
      })
      await writeFile(join(target, MARKER), `${definition.version}\n`)
      // Atomic switch of the `current` link.
      const link = join(harnessDir, `current-${versionDir}`)
      await symlink(versionDir, link)
      await rename(link, join(harnessDir, 'current'))
      const sizeBytes = await diskUsage(target)
      this.#forgetChecks(id)
      return { definition, dir: target, version: definition.version, sizeBytes }
    } catch (error) {
      await rm(target, { recursive: true, force: true })
      // npm's output ends with the cause; the beginning repeats the command.
      const message = (error as Error).message.split('\n').slice(-6).join('\n')
      throw new Error(message, { cause: error })
    }
  }

  /**
   * Removes the harness. Its credentials (`~/.claude`, `~/.codex`…) stay in HOME. `inUse`: why
   * it cannot be removed (a project, a run or a conversation uses it).
   */
  async uninstall(id: HarnessId, inUse?: HarnessInUse): Promise<Harness> {
    this.#tracker.assertIdle(id)
    if (inUse) throw conflict(inUse)
    this.#forgetChecks(id)
    await rm(join(this.root, id), { recursive: true, force: true })
    this.#tracker.uninstalled(id)
    return this.get(id)
  }

  /**
   * Opens an ACP session without sending a message: the harness says whether it is logged in
   * and offers its models. Kept for an hour if the login is good.
   */
  check(id: HarnessId, userId: string, force = false): Promise<HarnessCheck> {
    const key = `${userId}:${id}`
    const cached = this.#checks.get(key)
    if (!force && cached && Date.now() - cached.at < CHECK_TTL_MS) return cached.value
    const value = this.#check(id, userId).then((result) => {
      if (!result.authenticated) this.#checks.delete(key)
      return result
    })
    this.#checks.set(key, { at: Date.now(), value })
    return value
  }

  /** Forgets every user's check of a harness (install, update, removal). */
  #forgetChecks(id: HarnessId) {
    for (const key of this.#checks.keys()) if (key.endsWith(`:${id}`)) this.#checks.delete(key)
  }

  async #check(id: HarnessId, userId: string): Promise<HarnessCheck> {
    const installed = this.installed(id)
    if (!installed) return { authenticated: false, error: 'Harness not installed', models: [] }
    const { definition, dir } = installed
    const env = { ...inheritedEnv(), ...agentEnv(), ...this.accounts.env(userId) }
    if ((await definition.loggedIn?.(definition.cli(dir), env)) === false) {
      return { authenticated: false, error: 'Connexion requise', models: [] }
    }
    const cwd = await mkdtemp(join(tmpdir(), 'kanbrigade-check-'))
    const launch = definition.acp(dir, {})
    const agent = new AcpProcess(
      { ...launch, env: { ...launch.env, ...this.accounts.env(userId) } },
      cwd,
    )
    try {
      await withTimeout(agent.initialize(false), 60_000)
      const session = await withTimeout(
        agent.request(agent.agent.request('session/new', { cwd, mcpServers: [] })),
        60_000,
      )
      const models = definition.cliModels
        ? await definition.cliModels(definition.cli(dir))
        : sessionModels(session.configOptions)
      return { authenticated: true, models }
    } catch (error) {
      const message = (error as Error).message
      return {
        authenticated: false,
        error: isAuthError(error) ? 'Connexion requise' : message,
        models: [],
      }
    } finally {
      agent.close()
      await rm(cwd, { recursive: true, force: true })
    }
  }

  /** Models of the ready harnesses for a user (empty lists for those that do not answer). */
  async models(userId: string): Promise<AgentModels> {
    const entries = await Promise.all(
      this.ready().map(async (id) => [id, (await this.check(id, userId)).models] as const),
    )
    return Object.fromEntries(entries)
  }

  // ── Provider login (terminal) ────────────────────────────────────────────

  /** tmux session of a user's login (the `default` user keeps the name it had). */
  static loginSession(id: HarnessId, userId: string): string {
    return userId === DEFAULT_USER_ID ? `kb-login-${id}` : `kb-login-${userId}-${id}`
  }

  /** Starts the harness's login command in tmux for a user, in their HOME; the UI attaches to it. */
  async startLogin(id: HarnessId, userId: string): Promise<string> {
    const installed = this.installed(id)
    if (!installed) throw conflict('harnessNotReady')
    const name = HarnessService.loginSession(id, userId)
    await this.tmux.kill(name)
    await this.tmux.start({
      name,
      cwd: installed.dir,
      command: [installed.definition.cli(installed.dir), ...installed.definition.login],
      env: { TERM: 'xterm-256color', ...this.accounts.env(userId) },
    })
    this.#checks.delete(`${userId}:${id}`)
    return name
  }

  async loginAlive(id: HarnessId, userId: string): Promise<boolean> {
    return this.tmux.has(HarnessService.loginSession(id, userId))
  }
}

/** Models announced in the session options (category `model`), without the default. */
function sessionModels(options: unknown): AgentModel[] {
  const list = (options ?? []) as {
    category?: string
    type?: string
    options?: (
      | { value: string; name: string; description?: string | null }
      | { group: string; options: { value: string; name: string; description?: string | null }[] }
    )[]
  }[]
  const model = list.find((o) => o.category === 'model' && o.type === 'select')
  return (model?.options ?? [])
    .flatMap((o) => ('group' in o ? o.options : [o]))
    .filter((o) => o.value !== 'default')
    .map((o) => ({ value: o.value, label: o.name, description: o.description ?? undefined }))
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('The harness does not answer')), ms).unref(),
    ),
  ])
}
