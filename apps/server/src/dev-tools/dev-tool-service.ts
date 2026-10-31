import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEV_TOOLS, DevToolId, type DevTool } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { agentEnv, type AndroidSdk } from '../agents/agent-env.js'
import type { EventBus } from '../events/event-bus.js'
import { exec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'
import { androidPaths, androidSdkInstaller, systemAndroidSdk } from './android-sdk.js'
import { chromiumBinary, chromiumInstaller, systemChromium } from './chromium.js'
import type { DevToolInstaller } from './installer.js'
import { miseInstaller } from './mise.js'

/**
 * Outils de développement installés à la demande dans `DATA_DIR/tools` : mise dans `tools/bin`,
 * déjà dans le PATH du serveur et des agents, le SDK Android dans `tools/android` et le Chromium
 * des prévisualisations dans `tools/chromium`. Un outil déjà présent sur le serveur est utilisé
 * tel quel.
 */
export class DevToolService {
  readonly #installers: Record<DevToolId, DevToolInstaller>
  readonly #installing = new Map<DevToolId, Promise<void>>()
  readonly #errors = new Map<DevToolId, string>()
  readonly #installed = new Map<DevToolId, string>()
  readonly #system = new Map<DevToolId, string>()

  constructor(
    private readonly root: string,
    private readonly events: EventBus,
    private readonly log: FastifyBaseLogger,
  ) {
    this.#installers = {
      mise: miseInstaller(root),
      'android-sdk': androidSdkInstaller(root),
      chromium: chromiumInstaller(root),
    }
  }

  #versionFile(id: DevToolId) {
    return join(this.root, `${id}.version`)
  }

  async load() {
    await mkdir(join(this.root, 'bin'), { recursive: true })
    for (const id of DevToolId.options) {
      if (existsSync(this.#installers[id].installedPath)) {
        const version = await readFile(this.#versionFile(id), 'utf8').catch(() => '')
        this.#installed.set(id, version.trim())
        continue
      }
      const version = await this.#installers[id].detect()
      if (version) this.#system.set(id, version)
    }
  }

  list(): DevTool[] {
    return DevToolId.options.map((id) => this.get(id))
  }

  get(id: DevToolId): DevTool {
    const installed = this.#installed.get(id)
    const system = installed === undefined ? this.#system.get(id) : undefined
    const error = this.#errors.get(id)
    return {
      id,
      status: this.#installing.has(id)
        ? 'installing'
        : installed !== undefined || system
          ? 'ready'
          : error
            ? 'error'
            : 'absent',
      version: installed || system,
      targetVersion: this.#installers[id].version,
      system: Boolean(system),
      error,
    }
  }

  ready(id: DevToolId): boolean {
    return this.get(id).status === 'ready'
  }

  /** Installe l'outil s'il manque (un projet en a besoin), puis attend la fin de l'installation. */
  async ensure(id: DevToolId): Promise<boolean> {
    if (!this.ready(id)) this.install(id)
    await this.#installing.get(id)
    return this.ready(id)
  }

  /** Lance l'installation (ou la mise à jour) en arrière-plan ; l'état suit par `devTool.updated`. */
  install(id: DevToolId): DevTool {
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

  async #install(id: DevToolId) {
    const installer = this.#installers[id]
    this.#errors.delete(id)
    const work = await mkdtemp(join(this.root, `.${id}-`))
    try {
      await installer.install(work)
      await writeFile(this.#versionFile(id), `${installer.version}\n`)
      this.#installed.set(id, installer.version)
      this.log.info({ tool: id, version: installer.version }, 'outil de développement installé')
    } catch (error) {
      this.#errors.set(id, (error as Error).message)
      this.log.error({ err: error, tool: id }, `installation de ${DEV_TOOLS[id].name} impossible`)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  }

  /** Supprime ce que Kanbrigade a installé. Les versions d'outils de mise restent. */
  async uninstall(id: DevToolId): Promise<DevTool> {
    if (this.#installing.has(id)) throw conflict('Installation en cours')
    if (!this.#installed.has(id)) throw conflict('Cet outil n’a pas été installé par Kanbrigade')
    await this.#installers[id].uninstall()
    await rm(this.#versionFile(id), { force: true })
    this.#installed.delete(id)
    this.#errors.delete(id)
    this.#publish(id)
    return this.get(id)
  }

  /** SDK Android et JDK à donner aux agents, une fois installés. */
  androidSdk(): AndroidSdk | undefined {
    if (this.#installed.has('android-sdk')) return androidPaths(this.root)
    return this.#system.has('android-sdk') ? systemAndroidSdk() : undefined
  }

  /** Browser of the previews, once installed. */
  async chromiumPath(): Promise<string | undefined> {
    if (this.#installed.has('chromium')) return chromiumBinary(this.root)
    return this.#system.has('chromium') ? (await systemChromium())?.path : undefined
  }

  /** Installe les versions d'outils que demande le dossier (`.nvmrc`, `mise.toml`…). */
  async installVersions(cwd: string, signal?: AbortSignal): Promise<void> {
    await exec('mise', ['install'], {
      cwd,
      env: { ...process.env, ...agentEnv({ mise: true }) },
      timeoutMs: 30 * 60_000,
      signal,
    })
  }

  #publish(id: DevToolId) {
    this.events.publish({ type: 'devTool.updated', tool: this.get(id) })
  }
}
