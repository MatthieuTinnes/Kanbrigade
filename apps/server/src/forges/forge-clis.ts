import { chmod, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { FORGE_CLIS, ForgeKind, type ForgeCli } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { TmuxSessions } from '../agents/tmux.js'
import { download } from '../dev-tools/download.js'
import type { DevToolInstaller } from '../dev-tools/installer.js'
import { ToolInstalls } from '../dev-tools/tool-installs.js'
import type { EventBus } from '../events/event-bus.js'
import { exec, tryExec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import type { SettingsService } from '../settings/settings-service.js'
import { forgetCliTokens } from './credentials.js'
import { gitlabInstance } from './gitlab-instance.js'

type Arch = 'amd64' | 'arm64'

/**
 * Binaires officiels des releases, aux versions figées, avec l'empreinte SHA-256 que publie
 * chaque release (`checksums.txt`) : changer de version demande de reprendre les deux.
 */
const CLI_DEFINITIONS: Record<
  ForgeKind,
  { version: string; archive(version: string, arch: Arch): string; sha256: Record<Arch, string> }
> = {
  github: {
    version: '2.102.0',
    archive: (v, arch) =>
      `https://github.com/cli/cli/releases/download/v${v}/gh_${v}_linux_${arch}.tar.gz`,
    sha256: {
      amd64: 'bb766f710eef8ede859c18578c72c327597cd4c8a85b06001b1f3843c6019386',
      arm64: '7862c86c72f43df3a2d93ddde6f473285b4e2af61b494849846827e513ef6484',
    },
  },
  gitlab: {
    version: '1.123.0',
    archive: (v, arch) =>
      `https://gitlab.com/gitlab-org/cli/-/releases/v${v}/downloads/glab_${v}_linux_${arch}.tar.gz`,
    sha256: {
      amd64: '9c9ac4c2b74ec8709dec4819a4041050f3680c6aaa18f0ed30434081f4fe9bef',
      arm64: '1f2d0a885b28d08de341a597b2eb7204ce03d4e67b008efecab9951e4b014f0c',
    },
  },
}

const ARCHES: Partial<Record<NodeJS.Architecture, Arch>> = { x64: 'amd64', arm64: 'arm64' }

/** Ajoute `tools/bin` en tête du PATH du serveur : agents, terminaux et lecture des jetons. */
export function addToolsToPath(toolsDir: string) {
  const bin = join(toolsDir, 'bin')
  const path = process.env.PATH ?? ''
  if (!path.split(delimiter).includes(bin)) process.env.PATH = [bin, path].join(delimiter)
}

/** `gh` or `glab` from its release archive, in `tools/bin`. */
function forgeCliInstaller(root: string, forge: ForgeKind): DevToolInstaller {
  const { command } = FORGE_CLIS[forge]
  const definition = CLI_DEFINITIONS[forge]
  const binary = join(root, 'bin', command)
  return {
    name: command,
    version: definition.version,
    installedPath: binary,

    async detect() {
      const out = await tryExec(command, ['--version'], { timeoutMs: 10_000 })
      return out ? /\d+\.\d+\.\d+/.exec(out)?.[0] : undefined
    },

    async install(work) {
      const arch = ARCHES[process.arch]
      if (process.platform !== 'linux' || !arch) {
        throw new Error(`Installation de ${command} prévue pour Linux (x64 ou arm64) seulement`)
      }
      const archive = join(work, 'archive.tar.gz')
      await download(definition.archive(definition.version, arch), archive, {
        algorithm: 'sha256',
        hex: definition.sha256[arch],
      })
      await exec('tar', ['-xzf', archive, '-C', work])
      // `bin/glab` à la racine de l'archive, `gh_<version>_linux_<arch>/bin/gh` pour gh.
      const out = await exec('find', [work, '-path', `*/bin/${command}`, '-type', 'f'])
      const extracted = out.split('\n')[0]
      if (!extracted) throw new Error(`${command} introuvable dans l'archive`)
      await chmod(extracted, 0o755)
      // Renommage atomique : les agents en cours gardent l'ancien binaire.
      await rename(extracted, binary)
      forgetCliTokens()
    },

    async uninstall() {
      await rm(binary, { force: true })
      forgetCliTokens()
    },
  }
}

/**
 * `gh` et `glab` installés à la demande dans `DATA_DIR/tools/bin` (le volume) : l'image ne
 * les embarque pas. Le chemin du binaire ne change pas d'une version à l'autre, si bien que
 * l'aide aux identifiants git qu'ils configurent reste valable après une mise à jour.
 * Un CLI déjà présent sur le serveur est utilisé tel quel.
 */
export class ForgeCliService {
  readonly #tools: ToolInstalls<ForgeKind>

  constructor(
    root: string,
    private readonly events: EventBus,
    private readonly tmux: TmuxSessions,
    private readonly settings: SettingsService,
    log: FastifyBaseLogger,
  ) {
    this.#tools = new ToolInstalls(
      root,
      { github: forgeCliInstaller(root, 'github'), gitlab: forgeCliInstaller(root, 'gitlab') },
      {
        label: 'forge CLI',
        notInstalled: 'Ce CLI n’a pas été installé par Kanbrigade',
        log,
        publish: (forge) => this.events.publish({ type: 'forgeCli.updated', cli: this.get(forge) }),
      },
    )
  }

  load() {
    return this.#tools.load()
  }

  list(): ForgeCli[] {
    return ForgeKind.options.map((forge) => this.get(forge))
  }

  get(forge: ForgeKind): ForgeCli {
    return { forge, ...this.#tools.get(forge) }
  }

  /** Lance l'installation (ou la mise à jour) en arrière-plan ; l'état suit par `forgeCli.updated`. */
  install(forge: ForgeKind): ForgeCli {
    this.#tools.install(forge)
    return this.get(forge)
  }

  /** Supprime le binaire installé par Kanbrigade. Sa connexion reste dans HOME. */
  async uninstall(forge: ForgeKind): Promise<ForgeCli> {
    await this.#tools.uninstall(forge)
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
}
