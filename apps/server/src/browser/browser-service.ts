import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { FastifyBaseLogger } from 'fastify'
import { CdpConnection } from './cdp.js'
import { BrowserTab } from './browser-tab.js'

/** Chromium stops after this long without tabs: it holds 150 to 300 MB. */
const IDLE_MS = 2 * 60_000
const LAUNCH_TIMEOUT_MS = 20_000

interface Browser {
  process: ChildProcess
  cdp: CdpConnection
  userAgents: { desktop: string; mobile: string }
}

/**
 * One headless Chromium for all the previews, started at the first tab and stopped when the last
 * one has been closed for a while. Each tab has its own browser context: cookies and storage of
 * one ticket's app do not leak into another's.
 */
export class BrowserService {
  #browser?: Promise<Browser>
  #process?: ChildProcess
  readonly #tabs = new Set<BrowserTab>()
  #idle?: NodeJS.Timeout
  /** Started before an update of Chromium: stops as soon as no tab uses it. */
  #outdated = false

  constructor(
    /** Path to the browser, installed if needed; fails if it cannot be. */
    private readonly executable: () => Promise<string>,
    /** Kanbrigade's port, that the pages cannot reach. */
    private readonly serverPort: number,
    private readonly log: FastifyBaseLogger,
  ) {}

  async openTab(url: string): Promise<BrowserTab> {
    clearTimeout(this.#idle)
    const browser = await this.#ensure()
    const { cdp } = browser
    const { browserContextId } = await cdp.send<{ browserContextId: string }>(
      'Target.createBrowserContext',
      { disposeOnDetach: true },
    )
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    })
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    })
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId })
    const tab = new BrowserTab(cdp.session(sessionId), {
      serverPort: this.serverPort,
      userAgents: browser.userAgents,
      onClose: async () => {
        this.#tabs.delete(tab)
        if (!cdp.closed) {
          await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
        }
        if (!this.#tabs.size) {
          this.#idle = setTimeout(() => void this.shutdown(), this.#outdated ? 0 : IDLE_MS)
        }
      },
    })
    this.#tabs.add(tab)
    try {
      await tab.init(url)
    } catch (error) {
      await tab.close()
      throw error
    }
    return tab
  }

  /**
   * Chromium was updated: the running browser stops once its last tab closes, so that the next
   * tab starts the new version. Its tabs keep the previous version's folder until then.
   */
  /** Whether Chromium runs, and its open tabs: for the system page. */
  stats(): { running: boolean; tabs: number } {
    return { running: !!this.#process, tabs: this.#tabs.size }
  }

  outdated() {
    // No process yet: the browser about to start is the new version.
    if (!this.#process) return
    this.#outdated = true
    if (!this.#tabs.size) void this.shutdown()
  }

  async shutdown() {
    clearTimeout(this.#idle)
    const browser = await this.#browser?.catch(() => undefined)
    this.#browser = undefined
    this.#process = undefined
    for (const tab of this.#tabs) tab.detached('Navigateur arrêté')
    this.#tabs.clear()
    if (!browser) return
    await browser.cdp.send('Browser.close').catch(() => {})
    if (browser.process.exitCode === null) browser.process.kill('SIGKILL')
  }

  #ensure(): Promise<Browser> {
    this.#browser ??= this.#launch().catch((error: unknown) => {
      this.#browser = undefined
      throw error
    })
    return this.#browser
  }

  async #launch(): Promise<Browser> {
    this.#outdated = false
    const executable = await this.executable()
    const userDataDir = await mkdtemp(join(tmpdir(), 'kanbrigade-chromium-'))
    const child = spawn(
      executable,
      [
        // The headless shell is headless only; Chrome and Chromium need the flag.
        ...(basename(executable).includes('headless-shell') ? [] : ['--headless=new']),
        '--remote-debugging-pipe',
        `--user-data-dir=${userDataDir}`,
        // In the container, Chrome cannot create the namespaces of its sandbox. The pages are
        // the project's code, which the agents already run unsandboxed.
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--disable-features=Translate,MediaRouter,OptimizationHints',
        '--mute-audio',
        '--force-color-profile=srgb',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] },
    )
    this.#process = child
    let stderr = ''
    child.stderr!.setEncoding('utf8')
    child.stderr!.on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)))
    const exited = new Promise<never>((_, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) => {
        void rm(userDataDir, { recursive: true, force: true })
        reject(new Error(`Chromium s’est arrêté (code ${code}) : ${lastLines(stderr)}`))
        if (this.#process !== child) return
        this.#process = undefined
        this.#browser = undefined
        this.log.warn({ code, signal, stderr: lastLines(stderr) }, 'Chromium stopped')
        for (const tab of this.#tabs) tab.detached('Le navigateur s’est arrêté')
        this.#tabs.clear()
      })
    })
    exited.catch(() => {})
    const cdp = new CdpConnection(child.stdio[3] as Writable, child.stdio[4] as Readable)
    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Chromium ne répond pas')), LAUNCH_TIMEOUT_MS).unref(),
      )
      const version = await Promise.race([
        cdp.send<{ userAgent: string; product: string }>('Browser.getVersion'),
        exited,
        timeout,
      ])
      this.log.info({ executable, version: version.product }, 'Chromium started')
      return { process: child, cdp, userAgents: userAgents(version.userAgent, version.product) }
    } catch (error) {
      // The pipe closes before the process reports its exit: its error, with Chrome's output,
      // says why it stopped.
      const exit = await Promise.race([
        exited.catch((reason: unknown) => reason as Error),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1000)),
      ])
      this.#process = undefined
      child.kill('SIGKILL')
      throw launchError(exit ?? (error as Error), stderr)
    }
  }
}

/** Without « Headless », that some sites refuse; for phones, Chrome on Android. */
function userAgents(userAgent: string, product: string): { desktop: string; mobile: string } {
  const major = /\/(\d+)\./.exec(product)?.[1] ?? '140'
  return {
    desktop: userAgent.replace('HeadlessChrome', 'Chrome'),
    mobile: `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`,
  }
}

/** Chrome's message for a library missing from the system (outside of the Docker image). */
const MISSING_LIBRARY = /error while loading shared libraries: (\S+?):/

function launchError(error: Error, stderr: string): Error {
  const library = MISSING_LIBRARY.exec(stderr)?.[1]
  if (!library) return error
  return new Error(
    `bibliothèque système ${library} absente du serveur. L’image Docker de Kanbrigade les ` +
      'contient ; ailleurs, installez les dépendances de Chrome (Debian, Ubuntu : ' +
      'libnss3, libasound2 ou libasound2t64, libgbm1…)',
  )
}

function lastLines(text: string): string {
  return text.trim().split('\n').slice(-5).join('\n')
}
