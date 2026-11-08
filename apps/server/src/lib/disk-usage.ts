import { existsSync } from 'node:fs'
import { tryExec } from './exec.js'

/**
 * Bytes the paths take on the disk, a symlink given as a path followed (`tools/chromium`);
 * undefined when none exists.
 */
export async function diskUsage(...paths: string[]): Promise<number | undefined> {
  const existing = paths.filter((path) => existsSync(path))
  if (!existing.length) return undefined
  const out = await tryExec('du', ['-sbcH', '--', ...existing], { timeoutMs: 60_000 })
  // The last line holds the total.
  const bytes = Number(out?.trim().split('\n').at(-1)?.split('\t')[0])
  return out && Number.isFinite(bytes) ? bytes : undefined
}
