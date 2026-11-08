import { lstat, statfs } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { tryExec } from '../lib/exec.js'

/**
 * Disk space of every folder under `root`, down to `depth` levels, keyed by its path relative to
 * `root` (`''` for `root` itself, `/` separators). One `du` walks the whole tree: a file
 * hard-linked in two folders counts once. Folders `du` cannot read count for what it could.
 */
export async function folderSizes(
  root: string,
  depth: number,
  timeoutMs = 10 * 60_000,
): Promise<Map<string, number>> {
  // `-k` rather than `-B1`: BSD du (macOS, in development) has no `-B`.
  const out = await tryExec('du', ['-k', '-d', String(depth), root], {
    timeoutMs,
    okCodes: [1],
  })
  return parseDu(out ?? '', root)
}

export function parseDu(out: string, root: string): Map<string, number> {
  const sizes = new Map<string, number>()
  for (const line of out.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab < 0) continue
    const kb = Number(line.slice(0, tab))
    if (!Number.isFinite(kb)) continue
    const path = relative(root, line.slice(tab + 1))
      .split(sep)
      .join('/')
    sizes.set(path, kb * 1024)
  }
  return sizes
}

/** Disk space of one file (its blocks, like `du`); 0 if it does not exist. */
export async function fileSize(path: string): Promise<number> {
  const stats = await lstat(path).catch(() => undefined)
  return stats ? stats.blocks * 512 : 0
}

/** Size and usage of the filesystem holding `path`. */
export async function volumeUsage(path: string) {
  const fs = await statfs(path)
  return {
    totalBytes: fs.blocks * fs.bsize,
    usedBytes: (fs.blocks - fs.bfree) * fs.bsize,
    freeBytes: fs.bavail * fs.bsize,
  }
}
