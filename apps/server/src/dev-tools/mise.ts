import { chmod, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { miseDataDir, miseShimsDir } from '../agents/agent-env.js'
import { tryExec } from '../lib/exec.js'
import { download } from './download.js'
import type { DevToolInstaller } from './installer.js'
import VERSIONS from './versions.json' with { type: 'json' }

/** Pinned release, with the SHA-256 checksums it publishes (`versions.json`, `pnpm tools:bump`). */
const { version: VERSION, sha256: SHA256 } = VERSIONS.mise

type Arch = 'x64' | 'arm64'
const ARCHES: Partial<Record<NodeJS.Architecture, Arch>> = { x64: 'x64', arm64: 'arm64' }

/** Official mise binary, at a pinned version, in `tools/bin`. */
export function miseInstaller(root: string): DevToolInstaller {
  const binary = join(root, 'bin', 'mise')
  return {
    name: 'mise',
    version: VERSION,
    installedPath: binary,

    async detect() {
      const out = await tryExec('mise', ['--version'], { timeoutMs: 10_000 })
      return out ? /\d+\.\d+\.\d+/.exec(out)?.[0] : undefined
    },

    async install(work) {
      const arch = ARCHES[process.arch]
      if (process.platform !== 'linux' || !arch) {
        throw new Error('Installation de mise prévue pour Linux (x64 ou arm64) seulement')
      }
      const file = join(work, 'mise')
      await download(
        `https://github.com/jdx/mise/releases/download/v${VERSION}/mise-v${VERSION}-linux-${arch}`,
        file,
        { algorithm: 'sha256', hex: SHA256[arch] },
      )
      await chmod(file, 0o755)
      // Atomic rename: the running agents keep the old binary.
      await rename(file, binary)
    },

    // The tool versions it installed count: they are what grows.
    diskPaths: () => [binary, miseDataDir()],

    async uninstall() {
      await rm(binary, { force: true })
      // The shims point to the removed binary. The tool versions stay.
      await rm(miseShimsDir(), { recursive: true, force: true })
    },
  }
}
