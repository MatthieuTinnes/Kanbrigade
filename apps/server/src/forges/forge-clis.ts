import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { FORGE_CLIS, ForgeKind, type ForgeCli } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { TmuxSessions } from '../agents/tmux.js'
import type { EventBus } from '../events/event-bus.js'
import { exec, tryExec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import type { SettingsService } from '../settings/settings-service.js'
import { forgetCliTokens } from './credentials.js'
import { gitlabInstance } from './forge-service.js'

const DOWNLOAD_TIMEOUT_MS = 5 * 60_000

/** Binaires officiels des releases, aux versions figées. `arch` : `amd64` ou `arm64`. */
const CLI_DEFINITIONS: Record<
  ForgeKind,
  { version: string; archive(version: string, arch: string): string }
> = {
  github: {
    version: '2.102.0',
    archive: (v, arch) =>
      `https://github.com/cli/cli/releases/download/v${v}/gh_${v}_linux_${arch}.tar.gz`,
  },
  gitlab: {
    version: '1.123.0',
    archive: (v, arch) =>
      `https://gitlab.com/gitlab-org/cli/-/releases/v${v}/downloads/glab_${v}_linux_${arch}.tar.gz`,
  },
}

const ARCHES: Partial<Record<NodeJS.Architecture, string>> = { x64: 'amd64', arm64: 'arm64' }

/** Ajoute `tools/bin` en tête du PATH du serveur : agents, terminaux et lecture des jetons. */
export function addToolsToPath(toolsDir: string) {
  const bin = join(toolsDir, 'bin')
  const path = process.env.PATH ?? ''
  if (!path.split(delimiter).includes(bin)) process.env.PATH = [bin, path].join(delimiter)
}

/**
 * `gh` et `glab` installés à la demande dans `DATA_DIR/tools/bin` (le volume) : l'image ne
 * les embarque pas. Le chemin du binaire ne change pas d'une version à l'autre, si bien que
 * l'aide aux identifiants git qu'ils configurent reste valable après une mise à jour.
 * Un CLI déjà présent sur le serveur est utilisé tel quel.
 */
export class ForgeCliService {
  readonly #installing = new Map<ForgeKind, Promise<void>>()
  readonly #errors = new Map<ForgeKind, string>()
  readonly #installed = new Map<ForgeKind, string>()
  readonly #system = new Map<ForgeKind, string>()

  constructor(
    private readonly root: string,
    private readonly events: EventBus,
    private readonly tmux: TmuxSessions,
    private readonly settings: SettingsService,
    private readonly log: FastifyBaseLogger,
  ) {}

  get #bin() {
    return join(this.root, 'bin')
  }

  #binary(forge: ForgeKind) {
    return join(this.#bin, FORGE_CLIS[forge].command)
  }

  #versionFile(forge: ForgeKind) {
    return join(this.root, `${FORGE_CLIS[forge].command}.version`)
  }

  async load() {
    await mkdir(this.#bin, { recursive: true })
    for (const forge of ForgeKind.options) {
      if (existsSync(this.#binary(forge))) {
        const version = await readFile(this.#versionFile(forge), 'utf8').catch(() => '')
        this.#installed.set(forge, version.trim())
        continue
      }
      const out = await tryExec(FORGE_CLIS[forge].command, ['--version'], { timeoutMs: 10_000 })
      const version = out && /\d+\.\d+\.\d+/.exec(out)?.[0]
      if (version) this.#system.set(forge, version)
    }
  }

  list(): ForgeCli[] {
    return ForgeKind.options.map((forge) => this.get(forge))
  }

  get(forge: ForgeKind): ForgeCli {
    const installed = this.#installed.get(forge)
    const system = installed === undefined ? this.#system.get(forge) : undefined
    const error = this.#errors.get(forge)
    return {
      forge,
      status: this.#installing.has(forge)
        ? 'installing'
        : installed !== undefined || system
          ? 'ready'
          : error
            ? 'error'
            : 'absent',
      version: installed || system,
      targetVersion: CLI_DEFINITIONS[forge].version,
      system: Boolean(system),
      error,
    }
  }

  /** Lance l'installation (ou la mise à jour) en arrière-plan ; l'état suit par `forgeCli.updated`. */
  install(forge: ForgeKind): ForgeCli {
    if (!this.#installing.has(forge)) {
      const job = this.#install(forge).finally(() => {
        this.#installing.delete(forge)
        this.#publish(forge)
      })
      this.#installing.set(forge, job)
      this.#publish(forge)
    }
    return this.get(forge)
  }

  async #install(forge: ForgeKind) {
    const { command } = FORGE_CLIS[forge]
    const definition = CLI_DEFINITIONS[forge]
    this.#errors.delete(forge)
    const work = await mkdtemp(join(this.root, `.${command}-`))
    try {
      const arch = ARCHES[process.arch]
      if (process.platform !== 'linux' || !arch) {
        throw new Error(`Installation de ${command} prévue pour Linux (x64 ou arm64) seulement`)
      }
      const response = await fetch(definition.archive(definition.version, arch), {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`Téléchargement de ${command} : HTTP ${response.status}`)
      const archive = join(work, 'archive.tar.gz')
      await writeFile(archive, Buffer.from(await response.arrayBuffer()))
      await exec('tar', ['-xzf', archive, '-C', work])
      // `bin/glab` à la racine de l'archive, `gh_<version>_linux_<arch>/bin/gh` pour gh.
      const out = await exec('find', [work, '-path', `*/bin/${command}`, '-type', 'f'])
      const extracted = out.split('\n')[0]
      if (!extracted) throw new Error(`${command} introuvable dans l'archive`)
      await chmod(extracted, 0o755)
      // Renommage atomique : les agents en cours gardent l'ancien binaire.
      await rename(extracted, this.#binary(forge))
      await writeFile(this.#versionFile(forge), `${definition.version}\n`)
      this.#installed.set(forge, definition.version)
      forgetCliTokens()
      this.log.info({ cli: command, version: definition.version }, 'CLI de forge installé')
    } catch (error) {
      this.#errors.set(forge, (error as Error).message)
      this.log.error({ err: error, cli: command }, `installation de ${command} impossible`)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  }

  /** Supprime le binaire installé par Kanbrigade. Sa connexion reste dans HOME. */
  async uninstall(forge: ForgeKind): Promise<ForgeCli> {
    if (this.#installing.has(forge)) throw conflict('Installation en cours')
    if (!this.#installed.has(forge)) throw conflict('Ce CLI n’a pas été installé par Kanbrigade')
    await rm(this.#binary(forge), { force: true })
    await rm(this.#versionFile(forge), { force: true })
    this.#installed.delete(forge)
    this.#errors.delete(forge)
    forgetCliTokens()
    this.#publish(forge)
    return this.get(forge)
  }

  // ── Connexion à la forge (terminal) ──────────────────────────────────────

  static loginSession(forge: ForgeKind): string {
    return `kb-login-${FORGE_CLIS[forge].command}`
  }

  /** Lance `auth login` dans tmux ; l'interface s'y rattache (`/ws/forges/:forge/login`). */
  async startLogin(forge: ForgeKind): Promise<string> {
    const { command } = FORGE_CLIS[forge]
    if (this.get(forge).status !== 'ready') throw conflict(`${command} n’est pas installé`)
    const name = ForgeCliService.loginSession(forge)
    await this.tmux.kill(name)
    await this.tmux.start({
      name,
      cwd: homedir(),
      command: [command, 'auth', 'login', '--hostname', this.#host(forge)],
      env: { TERM: 'xterm-256color' },
    })
    forgetCliTokens()
    return name
  }

  loginAlive(forge: ForgeKind): Promise<boolean> {
    return this.tmux.has(ForgeCliService.loginSession(forge))
  }

  #host(forge: ForgeKind): string {
    return forge === 'github' ? 'github.com' : new URL(gitlabInstance(this.settings.get())).host
  }

  #publish(forge: ForgeKind) {
    this.events.publish({ type: 'forgeCli.updated', cli: this.get(forge) })
  }
}
