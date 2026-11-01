import { chmod, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { miseShimsDir } from '../agents/agent-env.js'
import { tryExec } from '../lib/exec.js'
import { download } from './download.js'
import type { DevToolInstaller } from './installer.js'

const VERSION = '2026.10.0'

const ARCHES: Partial<Record<NodeJS.Architecture, string>> = { x64: 'x64', arm64: 'arm64' }

/** Binaire officiel de mise, à une version figée, dans `tools/bin`. */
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
      )
      await chmod(file, 0o755)
      // Renommage atomique : les agents en cours gardent l'ancien binaire.
      await rename(file, binary)
    },

    async uninstall() {
      await rm(binary, { force: true })
      // Les shims pointent vers le binaire supprimé. Les versions d'outils restent.
      await rm(miseShimsDir(), { recursive: true, force: true })
    },
  }
}
