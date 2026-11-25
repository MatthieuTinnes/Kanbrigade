import { type DevTool, DevToolId, type ErrorCode } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { agentEnv, type AndroidSdk } from '../agents/agent-env.js'
import { misePackageManager, type PackageManager } from '../agents/package-manager.js'
import type { EventBus } from '../events/event-bus.js'
import { exec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import { androidPaths, androidSdkInstaller, systemAndroidSdk } from './android-sdk.js'
import { chromiumBinary, chromiumInstaller, systemChromium } from './chromium.js'
import { miseInstaller } from './mise.js'
import { ToolInstalls } from './tool-installs.js'

/** Why the unused mise versions cannot be removed now. */
export type MiseInUse = Extract<ErrorCode, 'miseUsedByRun' | 'miseUsedByPreview'>

/**
 * Development tools installed on demand in `DATA_DIR/tools`: mise in `tools/bin`, already
 * in the PATH of the server and of the agents, the Android SDK in `tools/android` and the
 * previews' Chromium in `tools/chromium`. A tool already present on the server is used
 * as is.
 */
export class DevToolService {
  readonly #tools: ToolInstalls<DevToolId>

  constructor(
    private readonly root: string,
    private readonly events: EventBus,
    log: FastifyBaseLogger,
  ) {
    this.#tools = new ToolInstalls(
      root,
      {
        mise: miseInstaller(root),
        'android-sdk': androidSdkInstaller(root),
        chromium: chromiumInstaller(root),
      },
      {
        label: 'dev tool',
        log,
        publish: (id) => this.events.publish({ type: 'devTool.updated', tool: this.get(id) }),
      },
    )
  }

  load() {
    return this.#tools.load()
  }

  list(): DevTool[] {
    return DevToolId.options.map((id) => this.get(id))
  }

  get(id: DevToolId): DevTool {
    return { id, ...this.#tools.get(id) }
  }

  ready(id: DevToolId): boolean {
    return this.#tools.ready(id)
  }

  /** Installs the tool if missing (a project needs it), then waits for the install to finish. */
  ensure(id: DevToolId): Promise<boolean> {
    return this.#tools.ensure(id)
  }

  /** Starts the install (or the update) in the background; state follows via `devTool.updated`. */
  install(id: DevToolId): DevTool {
    this.#tools.install(id)
    return this.get(id)
  }

  /** Removes what Kanbrigade installed. mise's tool versions stay. */
  async uninstall(id: DevToolId): Promise<DevTool> {
    await this.#tools.uninstall(id)
    return this.get(id)
  }

  /** Android SDK and JDK to give the agents, once installed. */
  androidSdk(): AndroidSdk | undefined {
    if (this.#tools.installed('android-sdk')) return androidPaths(this.root)
    return this.#tools.system('android-sdk') ? systemAndroidSdk() : undefined
  }

  /** Browser of the previews, once installed. */
  async chromiumPath(): Promise<string | undefined> {
    if (this.#tools.installed('chromium')) return chromiumBinary(this.root)
    return this.#tools.system('chromium') ? (await systemChromium())?.path : undefined
  }

  /**
   * Package manager whose version mise takes from the folder's package.json (see
   * `misePackageManager`), to pass to `installVersions` and `agentEnv`.
   */
  packageManager(cwd: string): Promise<PackageManager | undefined> {
    return misePackageManager(cwd, { ...process.env, ...agentEnv({ mise: true }) })
  }

  /**
   * Installs the tool versions the folder requires (`.nvmrc`, `mise.toml`…), plus the one
   * of the given package manager.
   */
  async installVersions(
    cwd: string,
    signal?: AbortSignal,
    packageManager?: PackageManager,
  ): Promise<void> {
    try {
      await exec('mise', ['install'], {
        cwd,
        env: { ...process.env, ...agentEnv({ mise: true, packageManager }) },
        timeoutMs: 30 * 60_000,
        signal,
      })
    } finally {
      void this.#tools.measure('mise')
    }
  }

  /**
   * Removes the tool versions no checkout uses anymore (`mise prune`): those of deleted
   * worktrees and clones. The package manager versions given through `MISE_<TOOL>_VERSION` go
   * too: the next `mise install` brings them back. `inUse`: why it cannot run now.
   */
  async pruneVersions(inUse?: MiseInUse): Promise<DevTool> {
    if (!this.ready('mise')) throw conflict('miseNotInstalled')
    if (inUse) throw conflict(inUse)
    await exec('mise', ['prune'], {
      env: { ...process.env, ...agentEnv({ mise: true }) },
      timeoutMs: 10 * 60_000,
    })
    await this.#tools.measure('mise')
    return this.get('mise')
  }
}
