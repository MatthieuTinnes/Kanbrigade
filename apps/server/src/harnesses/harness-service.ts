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
  HarnessId,
  type AgentModel,
  type AgentModels,
  type Harness,
  type HarnessCheck,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { TmuxSessions } from '../agents/tmux.js'
import type { EventBus } from '../events/event-bus.js'
import { exec, tryExec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import { AcpProcess, isAuthError } from './acp-process.js'
import { HARNESS_DEFINITIONS, type HarnessDefinition } from './catalog.js'

/** Durée pendant laquelle la vérification d'un harnais (connexion, modèles) est gardée. */
const CHECK_TTL_MS = 3600_000
const INSTALL_TIMEOUT_MS = 15 * 60_000
/** Fichier écrit à la fin d'une installation réussie : un dossier sans lui est à jeter. */
const MARKER = '.kanbrigade-installed'

export interface InstalledHarness {
  definition: HarnessDefinition
  dir: string
  version: string
  sizeBytes?: number
}

/**
 * Harnais installés à la demande dans `DATA_DIR/harnesses/<id>/<version>` (le volume) :
 * l'image n'embarque aucun agent. Le lien `current` désigne la version utilisée ;
 * une mise à jour s'installe à côté puis bascule le lien, sans gêner les agents en cours.
 */
export class HarnessService {
  readonly #installing = new Map<HarnessId, Promise<void>>()
  readonly #errors = new Map<HarnessId, string>()
  readonly #installed = new Map<HarnessId, InstalledHarness>()
  readonly #checks = new Map<HarnessId, { at: number; value: Promise<HarnessCheck> }>()

  constructor(
    private readonly root: string,
    private readonly events: EventBus,
    private readonly tmux: TmuxSessions,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Relit les installations et supprime les versions qui ne servent plus. */
  async load() {
    await mkdir(this.root, { recursive: true })
    for (const id of HarnessId.options) {
      const dir = join(this.root, id)
      const current = await readlink(join(dir, 'current')).catch(() => undefined)
      if (current && existsSync(join(dir, current, MARKER))) {
        const version = (await readFile(join(dir, current, MARKER), 'utf8')).trim()
        const target = join(dir, current)
        this.#installed.set(id, {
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
    const definition = HARNESS_DEFINITIONS[id]
    const installed = this.#installed.get(id)
    const error = this.#errors.get(id)
    return {
      id,
      status: this.#installing.has(id)
        ? 'installing'
        : installed
          ? 'ready'
          : error
            ? 'error'
            : 'absent',
      version: installed?.version,
      targetVersion: definition.version,
      sizeBytes: installed?.sizeBytes,
      error,
    }
  }

  installed(id: HarnessId): InstalledHarness | undefined {
    return this.#installed.get(id)
  }

  /** Harnais prêts, dans l'ordre du catalogue. */
  ready(): HarnessId[] {
    return HarnessId.options.filter((id) => this.#installed.has(id))
  }

  /** Lance l'installation (ou la mise à jour) en arrière-plan ; l'état suit par `harness.updated`. */
  install(id: HarnessId): Harness {
    if (!this.#installing.has(id)) {
      const job = this.#install(id).finally(() => {
        this.#installing.delete(id)
        this.#publish(id)
      })
      this.#installing.set(id, job)
      this.#publish(id)
    }
    return this.get(id)
  }

  async #install(id: HarnessId) {
    const definition = HARNESS_DEFINITIONS[id]
    this.#errors.delete(id)
    const harnessDir = join(this.root, id)
    // Le nom du dossier change avec les paquets : une mise à jour ne touche pas la version en service.
    const versionDir = `${definition.version}-${Date.now().toString(36)}`
    const target = join(harnessDir, versionDir)
    try {
      await mkdir(target, { recursive: true })
      await writeFile(join(target, 'package.json'), '{"private":true}\n')
      await exec(
        'npm',
        [
          'install',
          '--no-audit',
          '--no-fund',
          '--loglevel=error',
          '--omit=dev',
          ...definition.packages,
        ],
        { cwd: target, timeoutMs: INSTALL_TIMEOUT_MS },
      )
      await writeFile(join(target, MARKER), `${definition.version}\n`)
      // Bascule atomique du lien `current`.
      const link = join(harnessDir, `current-${versionDir}`)
      await symlink(versionDir, link)
      await rename(link, join(harnessDir, 'current'))
      this.#installed.set(id, {
        definition,
        dir: target,
        version: definition.version,
        sizeBytes: await diskUsage(target),
      })
      this.#checks.delete(id)
      this.log.info({ harness: id, version: definition.version }, 'harnais installé')
    } catch (error) {
      await rm(target, { recursive: true, force: true })
      const message = (error as Error).message.split('\n').slice(-6).join('\n')
      this.#errors.set(id, message)
      this.log.error({ err: error, harness: id }, 'installation du harnais impossible')
    }
  }

  /** Supprime le harnais. Ses identifiants (`~/.claude`, `~/.codex`…) restent dans HOME. */
  async uninstall(id: HarnessId, inUse: boolean): Promise<Harness> {
    if (this.#installing.has(id)) throw conflict('Installation en cours')
    if (inUse) throw conflict('Un projet utilise encore ce harnais pour une étape')
    this.#installed.delete(id)
    this.#errors.delete(id)
    this.#checks.delete(id)
    await rm(join(this.root, id), { recursive: true, force: true })
    this.#publish(id)
    return this.get(id)
  }

  /**
   * Ouvre une session ACP sans envoyer de message : le harnais dit s'il est connecté et
   * propose ses modèles. Gardé une heure si la connexion est bonne.
   */
  check(id: HarnessId, force = false): Promise<HarnessCheck> {
    const cached = this.#checks.get(id)
    if (!force && cached && Date.now() - cached.at < CHECK_TTL_MS) return cached.value
    const value = this.#check(id).then((result) => {
      if (!result.authenticated) this.#checks.delete(id)
      return result
    })
    this.#checks.set(id, { at: Date.now(), value })
    return value
  }

  async #check(id: HarnessId): Promise<HarnessCheck> {
    const installed = this.#installed.get(id)
    if (!installed) return { authenticated: false, error: 'Harnais non installé', models: [] }
    const { definition, dir } = installed
    const cwd = await mkdtemp(join(tmpdir(), 'kanbrigade-check-'))
    const agent = new AcpProcess(definition.acp(dir, {}), cwd)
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

  /** Modèles des harnais prêts (listes vides pour ceux qui ne répondent pas). */
  async models(): Promise<AgentModels> {
    const entries = await Promise.all(
      this.ready().map(async (id) => [id, (await this.check(id)).models] as const),
    )
    return Object.fromEntries(entries)
  }

  // ── Connexion au fournisseur (terminal) ──────────────────────────────────

  static loginSession(id: HarnessId): string {
    return `kb-login-${id}`
  }

  /** Lance la commande de connexion du harnais dans tmux ; l'interface s'y rattache. */
  async startLogin(id: HarnessId): Promise<string> {
    const installed = this.#installed.get(id)
    if (!installed) throw conflict('Harnais non installé')
    const name = HarnessService.loginSession(id)
    await this.tmux.kill(name)
    await this.tmux.start({
      name,
      cwd: installed.dir,
      command: [installed.definition.cli(installed.dir), ...installed.definition.login],
      env: { TERM: 'xterm-256color' },
    })
    this.#checks.delete(id)
    return name
  }

  async loginAlive(id: HarnessId): Promise<boolean> {
    return this.tmux.has(HarnessService.loginSession(id))
  }

  #publish(id: HarnessId) {
    this.events.publish({ type: 'harness.updated', harness: this.get(id) })
  }
}

/** Modèles annoncés dans les options de session (catégorie `model`), sans le défaut. */
export function sessionModels(options: unknown): AgentModel[] {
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

async function diskUsage(dir: string): Promise<number | undefined> {
  const out = await tryExec('du', ['-sb', dir], { timeoutMs: 30_000 })
  const bytes = Number(out?.split('\t')[0])
  return Number.isFinite(bytes) ? bytes : undefined
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Le harnais ne répond pas')), ms).unref(),
    ),
  ])
}
