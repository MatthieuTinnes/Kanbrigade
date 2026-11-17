import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, posix, relative, sep } from 'node:path'
import type { PreviewFile } from '@kanbrigade/shared'
import { addExcludes, gitPaths } from '../lib/git-exclude.js'
import { git } from '../lib/git.js'

/** Files the preview wrote in the worktree, with the hash of their content, in its git folder. */
const MANIFEST = 'kanbrigade-preview-files.json'
const EXCLUDE_HEADER = '# Preview files written by Kanbrigade'

export interface PreviewFilesResult {
  /** Paths written (or rewritten), relative to the worktree. */
  written: string[]
  /** Paths left as they were, with the reason. */
  skipped: { path: string; reason: string }[]
}

/**
 * Writes the project's preview files (`.env`…) in the ticket's worktree, out of git: their exact
 * paths go in the clone's `info/exclude`, before the files are written. A file already there is
 * never overwritten (tracked by git, or created by an agent), except one this function wrote
 * earlier and nobody changed since: it takes the project's current content.
 */
export async function writePreviewFiles(
  worktree: string,
  files: readonly PreviewFile[],
): Promise<PreviewFilesResult> {
  const result: PreviewFilesResult = { written: [], skipped: [] }
  if (!files.length) return result
  const paths = await gitPaths(worktree)
  const manifestFile = join(paths.gitDir, MANIFEST)
  const manifest = await readManifest(manifestFile)
  const root = await realpath(worktree)

  const toWrite: PreviewFile[] = []
  for (const file of files) {
    const path = posix.normalize(file.path.replaceAll('\\', '/'))
    const reason = await skipReason(worktree, root, path, manifest[path])
    if (reason) result.skipped.push({ path, reason })
    else toWrite.push({ path, content: file.content })
  }

  // Excluded before the write: `git status` or an agent's `git add -A` never sees them.
  await addExcludes(
    paths.exclude,
    EXCLUDE_HEADER,
    toWrite.map((file) => `/${file.path}`),
  )
  for (const file of toWrite) {
    await mkdir(dirname(join(worktree, file.path)), { recursive: true })
    await writeFile(join(worktree, file.path), file.content, { mode: 0o600 })
    manifest[file.path] = hash(file.content)
    result.written.push(file.path)
  }
  await writeFile(manifestFile, JSON.stringify(manifest))
  return result
}

/** Why the file is not written; undefined: it can be. */
async function skipReason(
  worktree: string,
  root: string,
  path: string,
  writtenHash: string | undefined,
): Promise<string | undefined> {
  if (!(await insideWorktree(root, join(worktree, path)))) {
    return 'son dossier sort du worktree (lien symbolique)'
  }
  const tracked = (await git(worktree, ['ls-files', '--', path])).trim()
  if (tracked) return 'fichier versionné dans le dépôt'
  const stats = await lstat(join(worktree, path)).catch(() => undefined)
  if (!stats) return undefined
  if (!stats.isFile()) return 'un dossier ou un lien porte déjà ce nom'
  const current = await readFile(join(worktree, path), 'utf8')
  if (writtenHash !== hash(current)) return 'fichier déjà présent dans le worktree'
  return undefined
}

/**
 * The nearest existing folder of the file resolves inside the worktree: a symbolic link of the
 * repository never sends the write elsewhere on the server.
 */
async function insideWorktree(root: string, file: string): Promise<boolean> {
  let dir = dirname(file)
  for (;;) {
    const real = await realpath(dir).catch(() => undefined)
    if (real !== undefined) {
      const rel = relative(root, real)
      return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith(sep))
    }
    const parent = dirname(dir)
    if (parent === dir) return false
    dir = parent
  }
}

async function readManifest(file: string): Promise<Record<string, string>> {
  try {
    const value: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    )
  } catch {
    return {}
  }
}

function hash(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}
