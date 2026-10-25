import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEV_TOOLS, DevToolId, type DevTool } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { agentEnv, miseShimsDir } from '../agents/agent-env.js'
import type { EventBus } from '../events/event-bus.js'
import { exec, tryExec } from '../lib/exec.js'
import { conflict } from '../lib/http-error.js'

const DOWNLOAD_TIMEOUT_MS = 5 * 60_000

/** Binaires officiels des releases, aux versions figées. `arch` : `x64` ou `arm64`. */
const TOOL_DEFINITIONS: Record<
  DevToolId,
  { version: string; binary(version: string, arch: string): string }
> = {
  mise: {
    version: '2026.10.0',
    binary: (v, arch) =>
      `https://github.com/jdx/mise/releases/download/v${v}/mise-v${v}-linux-${arch}`,
  },
}

const ARCHES: Partial<Record<NodeJS.Architecture, string>> = { x64: 'x64', arm64: 'arm64' }

/**
 * Outils de développement installés à la demande dans `DATA_DIR/tools/bin`, déjà dans le PATH
 * du serveur et des agents. mise installe à son tour, dans `HOME`, les versions de Node,
 * Python, Java… que demande chaque projet. Un outil déjà présent sur le serveur est utilisé tel quel.
 */
export class DevToolService {
  readonly #installing = new Map<DevToolId, Promise<void>>()
  readonly #errors = new Map<DevToolId, string>()
  readonly #installed = new Map<DevToolId, string>()
  readonly #system = new Map<DevToolId, string>()

  constructor(
    private readonly root: string,
    private readonly events: EventBus,
    private readonly log: FastifyBaseLogger,
  ) {}

  get #bin() {
    return join(this.root, 'bin')
  }

  #binary(id: DevToolId) {
    return join(this.#bin, DEV_TOOLS[id].command)
  }

  #versionFile(id: DevToolId) {
    return join(this.root, `${DEV_TOOLS[id].command}.version`)
  }

  async load() {
    await mkdir(this.#bin, { recursive: true })
    for (const id of DevToolId.options) {
      if (existsSync(this.#binary(id))) {
        const version = await readFile(this.#versionFile(id), 'utf8').catch(() => '')
        this.#installed.set(id, version.trim())
        continue
      }
      const out = await tryExec(DEV_TOOLS[id].command, ['--version'], { timeoutMs: 10_000 })
      const version = out && /\d+\.\d+\.\d+/.exec(out)?.[0]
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
      targetVersion: TOOL_DEFINITIONS[id].version,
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
    const { command } = DEV_TOOLS[id]
    const definition = TOOL_DEFINITIONS[id]
    this.#errors.delete(id)
    const work = await mkdtemp(join(this.root, `.${command}-`))
    try {
      const arch = ARCHES[process.arch]
      if (process.platform !== 'linux' || !arch) {
        throw new Error(`Installation de ${command} prévue pour Linux (x64 ou arm64) seulement`)
      }
      const response = await fetch(definition.binary(definition.version, arch), {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`Téléchargement de ${command} : HTTP ${response.status}`)
      const downloaded = join(work, command)
      await writeFile(downloaded, Buffer.from(await response.arrayBuffer()))
      await chmod(downloaded, 0o755)
      // Renommage atomique : les agents en cours gardent l'ancien binaire.
      await rename(downloaded, this.#binary(id))
      await writeFile(this.#versionFile(id), `${definition.version}\n`)
      this.#installed.set(id, definition.version)
      this.log.info(
        { tool: command, version: definition.version },
        'outil de développement installé',
      )
    } catch (error) {
      this.#errors.set(id, (error as Error).message)
      this.log.error({ err: error, tool: command }, `installation de ${command} impossible`)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  }

  /**
   * Supprime le binaire installé par Kanbrigade, et les shims de mise qui pointent dessus.
   * Les versions d'outils installées restent dans HOME.
   */
  async uninstall(id: DevToolId): Promise<DevTool> {
    if (this.#installing.has(id)) throw conflict('Installation en cours')
    if (!this.#installed.has(id)) throw conflict('Cet outil n’a pas été installé par Kanbrigade')
    await rm(this.#binary(id), { force: true })
    await rm(this.#versionFile(id), { force: true })
    if (id === 'mise') await rm(miseShimsDir(), { recursive: true, force: true })
    this.#installed.delete(id)
    this.#errors.delete(id)
    this.#publish(id)
    return this.get(id)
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
