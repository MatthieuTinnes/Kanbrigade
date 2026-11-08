import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyBaseLogger } from 'fastify'
import { diskUsage } from '../lib/disk-usage.js'
import { conflict } from '../lib/http-error.js'
import { InstallTracker, type InstallState } from './install-tracker.js'
import type { DevToolInstaller } from './installer.js'

/**
 * Tools installed by their `DevToolInstaller` in `DATA_DIR/tools`, with the installed version in
 * `<name>.version`: the forge CLIs and the dev tools. A tool already on the server is used as is.
 */
export class ToolInstalls<Id extends string> {
  readonly #tracker: InstallTracker<Id>
  readonly #notInstalled: string
  readonly #publish: (id: Id) => void
  /** What each tool takes on the disk, measured in the background. */
  readonly #sizes = new Map<Id, number>()

  constructor(
    private readonly root: string,
    private readonly installers: Record<Id, DevToolInstaller>,
    options: {
      /** Kind of tool in the logs. */
      label: string
      /** Conflict message when removing a tool Kanbrigade did not install. */
      notInstalled: string
      log: FastifyBaseLogger
      publish: (id: Id) => void
    },
  ) {
    this.#tracker = new InstallTracker(options.label, options.log, options.publish)
    this.#notInstalled = options.notInstalled
    this.#publish = options.publish
  }

  #versionFile(id: Id) {
    return join(this.root, `${this.installers[id].name}.version`)
  }

  async load() {
    await mkdir(join(this.root, 'bin'), { recursive: true })
    for (const id of Object.keys(this.installers) as Id[]) {
      const installer = this.installers[id]
      await installer.prune?.()
      if (existsSync(installer.installedPath)) {
        const version = await readFile(this.#versionFile(id), 'utf8').catch(() => '')
        this.#tracker.setInstalled(id, { version: version.trim() })
        continue
      }
      const version = await installer.detect()
      if (version) this.#tracker.setSystem(id, version)
    }
    // `du` can take a few seconds over mise's tool versions: not before startup.
    for (const id of Object.keys(this.installers) as Id[]) void this.measure(id)
  }

  get(id: Id): InstallState & { targetVersion: string; sizeBytes?: number } {
    return {
      ...this.#tracker.state(id),
      targetVersion: this.installers[id].version,
      sizeBytes: this.#sizes.get(id),
    }
  }

  /** Measures again what the tool takes on the disk, and publishes it if it changed. */
  async measure(id: Id) {
    const before = this.#sizes.get(id)
    await this.#measure(id)
    if (this.#sizes.get(id) !== before) this.#publish(id)
  }

  async #measure(id: Id) {
    const installer = this.installers[id]
    const size = await diskUsage(...(installer.diskPaths?.() ?? [installer.installedPath]))
    if (size === undefined) this.#sizes.delete(id)
    else this.#sizes.set(id, size)
  }

  ready(id: Id): boolean {
    return this.#tracker.state(id).status === 'ready'
  }

  /** Installed by Kanbrigade. */
  installed(id: Id): boolean {
    return this.#tracker.installed(id) !== undefined
  }

  /** Found on the server, outside Kanbrigade. */
  system(id: Id): boolean {
    return this.#tracker.hasSystem(id)
  }

  /** Installs the tool if it is missing, then waits for the installation to end. */
  async ensure(id: Id): Promise<boolean> {
    if (!this.ready(id)) this.install(id)
    await this.#tracker.wait(id)
    return this.ready(id)
  }

  /** Starts the installation (or the update) in the background. */
  install(id: Id) {
    const installer = this.installers[id]
    this.#tracker.start(id, async () => {
      const work = await mkdtemp(join(this.root, `.${installer.name}-`))
      try {
        await installer.install(work)
        await writeFile(this.#versionFile(id), `${installer.version}\n`)
        await this.#measure(id)
        return { version: installer.version }
      } finally {
        await rm(work, { recursive: true, force: true })
      }
    })
  }

  /** Removes what Kanbrigade installed. */
  async uninstall(id: Id) {
    this.#tracker.assertIdle(id)
    if (!this.installed(id)) throw conflict(this.#notInstalled)
    await this.installers[id].uninstall()
    await rm(this.#versionFile(id), { force: true })
    await this.#measure(id)
    this.#tracker.uninstalled(id)
  }
}
