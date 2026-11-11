import { chmod, rename, rm } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { DEFAULT_USER_ID, FORGE_CLIS, ForgeKind, type ForgeCli } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { Accounts } from '../accounts/accounts.js'
import type { TmuxSessions } from '../agents/tmux.js'
import { download } from '../dev-tools/download.js'
import type { DevToolInstaller } from '../dev-tools/installer.js'
import { ToolInstalls } from '../dev-tools/tool-installs.js'
import VERSIONS from '../dev-tools/versions.json' with { type: 'json' }
import type { EventBus } from '../events/event-bus.js'
import { exec, tryExec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import type { SettingsService } from '../settings/settings-service.js'
import { forgetCliTokens } from './credentials.js'
import { gitlabInstance } from './gitlab-instance.js'

type Arch = 'amd64' | 'arm64'

/**
 * Official release binaries, at the versions pinned in `versions.json` with the SHA-256
 * checksums each release publishes (`pnpm tools:bump` updates both).
 */
const CLI_DEFINITIONS: Record<
  ForgeKind,
  { version: string; archive(version: string, arch: Arch): string; sha256: Record<Arch, string> }
> = {
  github: {
    ...VERSIONS.gh,
    archive: (v, arch) =>
      `https://github.com/cli/cli/releases/download/v${v}/gh_${v}_linux_${arch}.tar.gz`,
  },
  gitlab: {
    ...VERSIONS.glab,
    archive: (v, arch) =>
      `https://gitlab.com/gitlab-org/cli/-/releases/v${v}/downloads/glab_${v}_linux_${arch}.tar.gz`,
  },
}

const ARCHES: Partial<Record<NodeJS.Architecture, Arch>> = { x64: 'amd64', arm64: 'arm64' }

/** Puts `tools/bin` at the front of the server's PATH: agents, terminals and token reading. */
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
      // `bin/glab` at the root of the archive, `gh_<version>_linux_<arch>/bin/gh` for gh.
      const out = await exec('find', [work, '-path', `*/bin/${command}`, '-type', 'f'])
      const extracted = out.split('\n')[0]
      if (!extracted) throw new Error(`${command} introuvable dans l'archive`)
      await chmod(extracted, 0o755)
      // Atomic rename: the running agents keep the old binary.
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
 * `gh` and `glab` installed on demand in `DATA_DIR/tools/bin` (the volume): the image does
 * not ship them. The binary's path does not change from one version to the next, so the
 * git credential helper they configure stays valid after an update.
 * A CLI already present on the server is used as is.
 */
export class ForgeCliService {
  readonly #tools: ToolInstalls<ForgeKind>

  constructor(
    root: string,
    private readonly events: EventBus,
    private readonly tmux: TmuxSessions,
    private readonly settings: SettingsService,
    /** Each user logs their own account in, in their HOME. */
    private readonly accounts: Pick<Accounts, 'env' | 'home'>,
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

  /** Starts the install (or the update) in the background; state follows via `forgeCli.updated`. */
  install(forge: ForgeKind): ForgeCli {
    this.#tools.install(forge)
    return this.get(forge)
  }

  /** Removes the binary installed by Kanbrigade. Its login stays in HOME. */
  async uninstall(forge: ForgeKind): Promise<ForgeCli> {
    await this.#tools.uninstall(forge)
    return this.get(forge)
  }

  // ── Forge login (terminal) ───────────────────────────────────────────────

  /** tmux session of a user's login (the `default` user keeps the name it had). */
  static loginSession(forge: ForgeKind, userId: string): string {
    const { command } = FORGE_CLIS[forge]
    return userId === DEFAULT_USER_ID ? `kb-login-${command}` : `kb-login-${userId}-${command}`
  }

  /**
   * Starts `auth login` in tmux for a user, in their HOME; the UI attaches to it
   * (`/ws/forges/:forge/login`).
   */
  async startLogin(forge: ForgeKind, userId: string): Promise<string> {
    const { command } = FORGE_CLIS[forge]
    if (this.get(forge).status !== 'ready') throw conflict(`${command} n’est pas installé`)
    const name = ForgeCliService.loginSession(forge, userId)
    await this.tmux.kill(name)
    await this.tmux.start({
      name,
      cwd: this.accounts.home(userId),
      command: [command, 'auth', 'login', '--hostname', this.#host(forge, userId)],
      env: { TERM: 'xterm-256color', ...this.accounts.env(userId) },
    })
    forgetCliTokens()
    return name
  }

  loginAlive(forge: ForgeKind, userId: string): Promise<boolean> {
    return this.tmux.has(ForgeCliService.loginSession(forge, userId))
  }

  #host(forge: ForgeKind, userId: string): string {
    return forge === 'github'
      ? 'github.com'
      : new URL(gitlabInstance(this.settings.forUser(userId))).host
  }
}
