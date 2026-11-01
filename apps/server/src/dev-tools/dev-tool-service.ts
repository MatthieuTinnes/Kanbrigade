import { DevToolId, type DevTool } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { agentEnv, type AndroidSdk } from '../agents/agent-env.js'
import { misePackageManager, type PackageManager } from '../agents/package-manager.js'
import type { EventBus } from '../events/event-bus.js'
import { exec } from '../lib/exec.js'
import { androidPaths, androidSdkInstaller, systemAndroidSdk } from './android-sdk.js'
import { chromiumBinary, chromiumInstaller, systemChromium } from './chromium.js'
import { miseInstaller } from './mise.js'
import { ToolInstalls } from './tool-installs.js'

/**
 * Outils de développement installés à la demande dans `DATA_DIR/tools` : mise dans `tools/bin`,
 * déjà dans le PATH du serveur et des agents, le SDK Android dans `tools/android` et le Chromium
 * des prévisualisations dans `tools/chromium`. Un outil déjà présent sur le serveur est utilisé
 * tel quel.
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
        notInstalled: 'Cet outil n’a pas été installé par Kanbrigade',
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

  /** Installe l'outil s'il manque (un projet en a besoin), puis attend la fin de l'installation. */
  ensure(id: DevToolId): Promise<boolean> {
    return this.#tools.ensure(id)
  }

  /** Lance l'installation (ou la mise à jour) en arrière-plan ; l'état suit par `devTool.updated`. */
  install(id: DevToolId): DevTool {
    this.#tools.install(id)
    return this.get(id)
  }

  /** Supprime ce que Kanbrigade a installé. Les versions d'outils de mise restent. */
  async uninstall(id: DevToolId): Promise<DevTool> {
    await this.#tools.uninstall(id)
    return this.get(id)
  }

  /** SDK Android et JDK à donner aux agents, une fois installés. */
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
   * Installe les versions d'outils que demande le dossier (`.nvmrc`, `mise.toml`…), plus celle
   * du gestionnaire de paquets donné.
   */
  async installVersions(
    cwd: string,
    signal?: AbortSignal,
    packageManager?: PackageManager,
  ): Promise<void> {
    await exec('mise', ['install'], {
      cwd,
      env: { ...process.env, ...agentEnv({ mise: true, packageManager }) },
      timeoutMs: 30 * 60_000,
      signal,
    })
  }
}
