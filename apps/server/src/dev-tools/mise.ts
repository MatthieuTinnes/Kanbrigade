import { chmod, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { miseShimsDir } from '../agents/agent-env.js'
import { tryExec } from '../lib/exec.js'
import { download } from './download.js'
import type { DevToolInstaller } from './installer.js'

/**
 * Pinned release, with the SHA-256 checksum it publishes (`SHASUMS256.txt`): changing the
 * version means updating both.
 */
const VERSION = '2026.10.0'
const SHA256: Record<Arch, string> = {
  x64: '57ced973f968b8fbab07aa8e32bd7077d4a357e200a22356d98963c723c6de0a',
  arm64: '4b8cacffac83e8493fc5d1eef25f6365edba73ccbed5a1f3987b7cb3f5079656',
}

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

    async uninstall() {
      await rm(binary, { force: true })
      // The shims point to the removed binary. The tool versions stay.
      await rm(miseShimsDir(), { recursive: true, force: true })
    },
  }
}
