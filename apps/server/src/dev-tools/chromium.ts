import { createReadStream, createWriteStream, type WriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { dirname, join, resolve, sep } from 'node:path'
import { Unzip, UnzipInflate } from 'fflate'
import { tryExec } from '../lib/exec.js'
import { download } from './download.js'
import type { DevToolInstaller } from './installer.js'
import { pruneVersions, switchLink, versionedDir } from './versioned-dir.js'

/**
 * Chrome for Testing's headless shell: Chrome without its UI, enough to render and screencast
 * pages. Google publishes no checksum: this one is the archive's at the time it was pinned.
 */
const HEADLESS_SHELL = {
  version: '156.0.8078.80',
  url: 'https://storage.googleapis.com/chrome-for-testing-public/156.0.8078.80/linux64/chrome-headless-shell-linux64.zip',
  sha256: '547dcd374e02961bf998f6046a267644f8502225c36bb78ca307dab32a0b3eb4',
}

/** Chrome or Chromium already on the server, tried when Kanbrigade did not install one. */
const SYSTEM_BROWSERS = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']

/** `tools/chromium` links to the folder of the version in use (see `switchLink`). */
export function chromiumBinary(root: string): string {
  return join(root, 'chromium', 'chrome-headless-shell')
}

/** Browser already on the server: `CHROME_PATH`, else the first one found in the PATH. */
export async function systemChromium(): Promise<{ path: string; version: string } | undefined> {
  const candidates = process.env.CHROME_PATH ? [process.env.CHROME_PATH] : SYSTEM_BROWSERS
  for (const path of candidates) {
    const out = await tryExec(path, ['--version'], { timeoutMs: 10_000 })
    const version = out && /\d+\.\d+\.\d+\.\d+/.exec(out)?.[0]
    if (version) return { path, version }
  }
  return undefined
}

export function chromiumInstaller(root: string): DevToolInstaller {
  const dir = join(root, 'chromium')
  const binary = chromiumBinary(root)
  return {
    name: 'chromium',
    version: HEADLESS_SHELL.version,
    installedPath: binary,
    async detect() {
      return (await systemChromium())?.version
    },
    async install(work) {
      if (process.platform !== 'linux' || process.arch !== 'x64') {
        throw new Error(
          'Chrome for Testing n’existe que pour Linux x64 : installez Chromium sur le serveur, ou donnez son chemin dans CHROME_PATH',
        )
      }
      const zip = join(work, 'headless-shell.zip')
      await download(HEADLESS_SHELL.url, zip, { algorithm: 'sha256', hex: HEADLESS_SHELL.sha256 })
      const extracted = join(work, 'extracted')
      await extractZip(zip, extracted)
      const shell = join(extracted, 'chrome-headless-shell-linux64')
      await chmod(join(shell, 'chrome-headless-shell'), 0o755)
      // The running browser keeps the previous version's folder.
      const target = versionedDir(dir)
      await rename(shell, target)
      await switchLink(dir, target)
    },
    async uninstall() {
      await rm(dir, { recursive: true, force: true })
      await pruneVersions(dir)
    },
    prune: () => pruneVersions(dir),
  }
}

/**
 * Extracts the archive file by file: the headless shell holds 290 MB once extracted, too much to
 * unzip in memory. The image has no `unzip`, and fflate does not keep the execution rights.
 */
export async function extractZip(zip: string, target: string): Promise<void> {
  const root = resolve(target)
  await mkdir(root, { recursive: true })
  /** Writes started by the current chunk of the archive. */
  const writes: Promise<void>[] = []
  let failure: Error | undefined
  const unzip = new Unzip((file) => {
    const path = resolve(root, file.name)
    if (!path.startsWith(root + sep)) {
      failure = new Error(`Chemin interdit dans l’archive : ${file.name}`)
      return
    }
    if (file.name.endsWith('/')) return
    let out: Promise<WriteStream> | undefined
    let previous = Promise.resolve()
    file.ondata = (error, data, final) => {
      if (error) {
        failure = error
        return
      }
      out ??= mkdir(dirname(path), { recursive: true }).then(() => createWriteStream(path))
      const stream = out
      previous = previous.then(async () => {
        const writer = await stream
        if (!writer.write(data)) await once(writer, 'drain')
        if (final) {
          writer.end()
          await once(writer, 'finish')
        }
      })
      writes.push(previous)
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  for await (const chunk of createReadStream(zip)) {
    unzip.push(chunk as Uint8Array)
    if (failure) throw failure
    // Memory holds the files' data of one chunk of the archive at most.
    await Promise.all(writes.splice(0))
  }
  unzip.push(new Uint8Array(0), true)
  await Promise.all(writes.splice(0))
  if (failure) throw failure
}
