import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { git } from '../lib/git.js'
import { copySkillDir } from './skill-files.js'

/** Skills Kanbrigade installed in a working folder, kept in its private git folder. */
const MANIFEST = 'kanbrigade-skills.json'
const EXCLUDE_HEADER = '# Agent skills installed by Kanbrigade'

export interface SkillInstallOptions {
  /** Library skills to install. */
  names: string[]
  /** Skill folders the harness reads, relative to the working folder; installed in the first. */
  skillDirs: string[]
  /**
   * Only replace the skills installed earlier in the target folder: the chat checkout is shared
   * by conversations of different harnesses. Otherwise every skill installed earlier goes.
   */
  keepOtherDirs?: boolean
}

export interface SkillInstallResult {
  /** Paths installed, relative to the working folder. */
  installed: string[]
  /** Skills not installed: the repository already has one of that name. */
  shadowed: { name: string; path: string }[]
}

/**
 * Copies library skills into an agent's working folder (git worktree), where its harness
 * discovers them, without them ever being committed: their paths go in the clone's
 * `info/exclude`. Git reads that file from the common folder only, shared by the clone's
 * worktrees, hence exact paths. Operations on a clone are serialized.
 */
export class SkillInstaller {
  readonly #queues = new Map<string, Promise<unknown>>()

  constructor(private readonly libraryDir: string) {}

  install(dir: string, options: SkillInstallOptions): Promise<SkillInstallResult> {
    return this.#serialize(dir, async (paths) => {
      const [target] = options.skillDirs
      if (!target) return { installed: [], shadowed: [] }
      const manifest = await readManifest(paths.manifest)
      const keep = options.keepOtherDirs
        ? manifest.filter((path) => posix.dirname(path) !== target)
        : []
      await removeInstalled(
        dir,
        manifest.filter((path) => !keep.includes(path)),
      )

      const installed: string[] = []
      const shadowed: SkillInstallResult['shadowed'] = []
      for (const name of options.names) {
        if (!existsSync(join(this.libraryDir, name))) continue
        const existing = options.skillDirs
          .map((skillDir) => posix.join(skillDir, name))
          .find((candidate) => !keep.includes(candidate) && existsSync(join(dir, candidate)))
        if (existing) shadowed.push({ name, path: existing })
        else installed.push(posix.join(target, name))
      }
      // Excluded and recorded before the copy: a `git clean` never sees them untracked, and a
      // failed copy still gets cleaned up next time.
      await exclude(paths.exclude, installed)
      await writeManifest(paths.manifest, [...keep, ...installed])
      for (const path of installed) {
        await copySkillDir(join(this.libraryDir, posix.basename(path)), join(dir, path))
      }
      return { installed, shadowed }
    })
  }

  /** Removes every skill installed in the working folder. */
  remove(dir: string): Promise<void> {
    return this.#serialize(dir, async (paths) => {
      await removeInstalled(dir, await readManifest(paths.manifest))
      await writeManifest(paths.manifest, [])
    })
  }

  async #serialize<T>(dir: string, task: (paths: GitPaths) => Promise<T>): Promise<T> {
    const paths = await gitPaths(dir)
    const key = paths.exclude
    const result = (this.#queues.get(key) ?? Promise.resolve()).then(() => task(paths))
    const done = result.catch(() => undefined)
    this.#queues.set(key, done)
    void done.then(() => {
      if (this.#queues.get(key) === done) this.#queues.delete(key)
    })
    return result
  }
}

interface GitPaths {
  /** Private to the worktree. */
  manifest: string
  /** Shared by the clone and its worktrees. */
  exclude: string
}

async function gitPaths(dir: string): Promise<GitPaths> {
  const [gitDir, commonDir] = (
    await git(dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])
  )
    .trim()
    .split('\n')
  return { manifest: join(gitDir!, MANIFEST), exclude: join(commonDir!, 'info', 'exclude') }
}

async function readManifest(file: string): Promise<string[]> {
  try {
    const paths: unknown = JSON.parse(await readFile(file, 'utf8'))
    return Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

async function writeManifest(file: string, paths: string[]) {
  if (paths.length) await writeFile(file, JSON.stringify(paths))
  else await rm(file, { force: true })
}

/**
 * Removes installed skills, except those the repository tracks since: a checkout of a commit
 * that adds a skill at an ignored path overwrites the installed copy.
 */
async function removeInstalled(dir: string, paths: string[]) {
  for (const path of paths) {
    const tracked = (await git(dir, ['ls-files', '--', path])).trim()
    if (!tracked) await rm(join(dir, path), { recursive: true, force: true })
  }
}

/**
 * Adds the paths to the clone's `info/exclude`. They stay there once the skills are removed:
 * another worktree may still have the same skill installed.
 */
async function exclude(file: string, paths: string[]) {
  if (!paths.length) return
  const content = existsSync(file) ? await readFile(file, 'utf8') : ''
  const lines = new Set(content.split('\n'))
  const missing = paths.map((path) => `/${path}/`).filter((line) => !lines.has(line))
  if (!missing.length) return
  const header = lines.has(EXCLUDE_HEADER) ? [] : [EXCLUDE_HEADER]
  const prefix = content && !content.endsWith('\n') ? '\n' : ''
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${content}${prefix}${[...header, ...missing].join('\n')}\n`)
}
