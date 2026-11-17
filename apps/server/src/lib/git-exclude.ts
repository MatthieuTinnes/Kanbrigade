import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { git } from './git.js'

export interface GitPaths {
  /** Private to the worktree. */
  gitDir: string
  /** The clone's `info/exclude`, shared by the clone and its worktrees. */
  exclude: string
}

/** Git folders of a working folder (clone or worktree). */
export async function gitPaths(dir: string): Promise<GitPaths> {
  const [gitDir, commonDir] = (
    await git(dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])
  )
    .trim()
    .split('\n')
  return { gitDir: gitDir!, exclude: join(commonDir!, 'info', 'exclude') }
}

/** Writes to each `info/exclude` file, one after the other: skills and previews share them. */
const queues = new Map<string, Promise<unknown>>()

/**
 * Adds the patterns to an `info/exclude` file, under `header` (added once). Git reads that file
 * from the clone's common folder only, shared by its worktrees: patterns are exact paths
 * (`/apps/api/.env`), never removed since another worktree may still need them.
 */
export function addExcludes(file: string, header: string, patterns: string[]): Promise<void> {
  if (!patterns.length) return Promise.resolve()
  const result = (queues.get(file) ?? Promise.resolve()).then(async () => {
    const content = existsSync(file) ? await readFile(file, 'utf8') : ''
    const lines = new Set(content.split('\n'))
    const missing = [...new Set(patterns)].filter((line) => !lines.has(line))
    if (!missing.length) return
    const head = lines.has(header) ? [] : [header]
    const prefix = content && !content.endsWith('\n') ? '\n' : ''
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `${content}${prefix}${[...head, ...missing].join('\n')}\n`)
  })
  const done = result.catch(() => undefined)
  queues.set(file, done)
  void done.then(() => {
    if (queues.get(file) === done) queues.delete(file)
  })
  return result
}
