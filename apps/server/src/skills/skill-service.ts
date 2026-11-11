import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, posix, resolve, sep } from 'node:path'
import {
  enabledSkills,
  MAX_SKILL_ARCHIVE_SIZE,
  type HarnessId,
  type SkillActivations,
  type SkillRole,
  type GitSkillCandidate,
  type GitSkillScan,
  type GitSkillsBody,
  type ImportGitSkillsBody,
  type Settings,
  type Skill,
  type SkillDetail,
  type SkillSource,
} from '@kanbrigade/shared'
import { and, eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { skills as skillsTable } from '../db/schema.js'
import type { EventBus } from '../events/event-bus.js'
import { SERVER_ACCOUNT, type CliAccount } from '../accounts/accounts.js'
import { githubCredentials, gitlabCredentials } from '../forges/credentials.js'
import { gitlabInstance } from '../forges/gitlab-instance.js'
import { HARNESS_DEFINITIONS } from '../harnesses/catalog.js'
import { CommandError, exec } from '../lib/exec.js'
import { conflict, HttpError, notFound } from '../lib/http-error.js'
import {
  copySkillDir,
  findSkillDirs,
  listSkillFiles,
  parseSkillFile,
  readSkillDir,
  readZip,
  SKILL_FILE,
} from './skill-files.js'
import {
  SkillInstaller,
  type SkillInstallOptions,
  type SkillInstallResult,
} from './skill-installer.js'

type Row = typeof skillsTable.$inferSelect

/** A skill ready in a staging folder, to move into the library. */
interface Staged {
  dir: string
  name: string
  source: SkillSource
}

const badRequest = (message: string) => new HttpError(400, message)

/** Forge settings of the user the git imports authenticate with. */
type ForgeSettings = Pick<Settings, 'githubToken' | 'gitlabUrl' | 'gitlabToken'>

/**
 * The skill library of each user, created on first use: `dirOf` gives its folder.
 */
export class SkillLibraries {
  readonly #libraries = new Map<string, SkillService>()

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly dirOf: (userId: string) => string,
    private readonly settings: (userId: string) => ForgeSettings,
    private readonly account: (userId: string) => CliAccount,
  ) {}

  of(userId: string): SkillService {
    let library = this.#libraries.get(userId)
    if (!library) {
      library = new SkillService(
        this.db,
        this.events,
        this.dirOf(userId),
        () => this.settings(userId),
        userId,
        () => this.account(userId),
      )
      this.#libraries.set(userId, library)
    }
    return library
  }
}

/**
 * Library of agent skills of a user: one folder per skill in `dir`, its origin in SQLite.
 * Changes are serialized, and a skill's folder is replaced in one rename.
 */
export class SkillService {
  #queue: Promise<unknown> = Promise.resolve()
  readonly #installer: SkillInstaller

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly dir: string,
    private readonly settings: () => ForgeSettings,
    private readonly userId: string,
    /** The user's `gh`/`glab` accounts, for private repositories. */
    private readonly account: () => CliAccount = () => SERVER_ACCOUNT,
  ) {
    this.#installer = new SkillInstaller(dir)
  }

  /**
   * Installs in an agent's working folder the library skills the project enables for the role,
   * in the folder its harness reads, in place of those installed there before.
   */
  installFor(
    workdir: string,
    activations: SkillActivations,
    role: SkillRole,
    harness: HarnessId,
    options: Pick<SkillInstallOptions, 'keepOtherDirs'> = {},
  ): Promise<SkillInstallResult> {
    return this.#installer.install(workdir, {
      names: enabledSkills(this.#names(), activations, role),
      skillDirs: HARNESS_DEFINITIONS[harness].skillDirs,
      ...options,
    })
  }

  async list(): Promise<Skill[]> {
    const rows = this.db.select().from(skillsTable).where(this.#mine()).all()
    const skills = await Promise.all(rows.map((row) => this.#toSkill(row)))
    return skills.sort((a, b) => a.name.localeCompare(b.name))
  }

  async get(name: string): Promise<SkillDetail> {
    const skill = await this.#toSkill(this.#row(name))
    const dir = join(this.dir, name)
    const content = await readFile(join(dir, SKILL_FILE), 'utf8').catch(() => '')
    return { ...skill, content, files: await listSkillFiles(dir) }
  }

  /** New skill written in the editor. */
  create(content: string): Promise<Skill> {
    return this.#serialize(async () => {
      const { name } = parseSkillFile(content)
      this.#checkFree([name])
      const staging = await this.#staging()
      try {
        await writeFile(join(staging, SKILL_FILE), content)
        const [skill] = await this.#install([{ dir: staging, name, source: { type: 'editor' } }])
        return skill!
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    })
  }

  /**
   * Rewrites the `SKILL.md` of a skill. A skill imported from git becomes local: an update would
   * overwrite the change.
   */
  edit(name: string, content: string): Promise<Skill> {
    return this.#serialize(async () => {
      this.#row(name)
      const parsed = parseSkillFile(content)
      if (parsed.name !== name) {
        throw badRequest(
          `Le name du frontmatter doit rester « ${name} » : supprimez le skill et créez-en un autre pour le renommer`,
        )
      }
      await writeFile(join(this.dir, name, SKILL_FILE), content)
      return this.#save(name, { type: 'editor' })
    })
  }

  delete(name: string): Promise<void> {
    return this.#serialize(async () => {
      this.#row(name)
      await rm(join(this.dir, name), { recursive: true, force: true })
      this.db.delete(skillsTable).where(this.#mine(name)).run()
      this.events.publish({ type: 'skill.deleted', userId: this.userId, name })
    })
  }

  /** Skills found in a git repository, to pick those to import. */
  async scanGit(body: GitSkillsBody): Promise<GitSkillScan> {
    const source = gitSource(body)
    return this.#withCheckout(source, async (checkout, commit) => {
      const root = await subfolder(checkout, source.path)
      const existing = new Set(this.#names())
      const skills: GitSkillCandidate[] = []
      for (const dir of await findSkillDirs(root)) {
        const path = [source.path, dir].filter(Boolean).join('/')
        try {
          const { name, description } = await readSkillDir(join(root, dir))
          skills.push({ path, name, description, exists: existing.has(name) })
        } catch (error) {
          skills.push({
            path,
            name: posix.basename(path) || '',
            description: '',
            error: (error as Error).message,
            exists: false,
          })
        }
      }
      return { commit, skills }
    })
  }

  /** Imports the skills of a repository picked among those of `scanGit`. */
  async importGit(body: ImportGitSkillsBody): Promise<Skill[]> {
    const source = gitSource(body)
    const paths = [...new Set((body.paths ?? []).map((path) => cleanPath(path)))]
    return this.#serialize(() =>
      this.#withCheckout(source, async (checkout, commit) => {
        const staged: Staged[] = []
        for (const path of paths) {
          const dir = await subfolder(checkout, path)
          const { name } = await readSkillDir(dir).catch((error: Error) => {
            throw badRequest(`${path || SKILL_FILE} : ${error.message}`)
          })
          staged.push({ dir, name, source: { ...source, path, commit } })
        }
        this.#checkFree(staged.map((s) => s.name))
        return this.#install(staged)
      }),
    )
  }

  /** Pulls a skill imported from git again, from the same URL, ref and folder. */
  update(name: string): Promise<Skill> {
    return this.#serialize(async () => {
      const { source } = this.#row(name)
      if (source.type !== 'git') {
        throw conflict('Seuls les skills importés d’un dépôt git se mettent à jour')
      }
      return this.#withCheckout(source, async (checkout, commit) => {
        const dir = await subfolder(checkout, source.path)
        const parsed = await readSkillDir(dir)
        if (parsed.name !== name) {
          throw badRequest(`Le skill de ce dossier du dépôt s’appelle désormais « ${parsed.name} »`)
        }
        const [skill] = await this.#install([{ dir, name, source: { ...source, commit } }])
        return skill!
      })
    })
  }

  /** Imports every skill of a zip archive. */
  importZip(data: Uint8Array): Promise<Skill[]> {
    return this.#serialize(async () => {
      if (data.length > MAX_SKILL_ARCHIVE_SIZE) throw archiveTooLarge()
      const files = readZip(data)
      const staging = await this.#staging()
      try {
        for (const [path, content] of files) {
          const target = join(staging, path)
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, content)
        }
        const dirs = await findSkillDirs(staging)
        if (!dirs.length) throw badRequest('L’archive ne contient aucun fichier SKILL.md')
        const staged: Staged[] = []
        for (const dir of dirs) {
          const { name } = await readSkillDir(join(staging, dir)).catch((error: Error) => {
            throw badRequest(`${dir ? `${dir}/` : ''}${SKILL_FILE} : ${error.message}`)
          })
          staged.push({ dir: join(staging, dir), name, source: { type: 'zip' } })
        }
        this.#checkFree(staged.map((s) => s.name))
        return await this.#install(staged)
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    })
  }

  /** Copies staged skills into the library, then records them. */
  async #install(staged: Staged[]): Promise<Skill[]> {
    await mkdir(this.dir, { recursive: true })
    const copies: { name: string; dir: string; source: SkillSource }[] = []
    try {
      for (const skill of staged) {
        const copy = await this.#staging()
        copies.push({ ...skill, dir: copy })
        await copySkillDir(skill.dir, copy)
      }
    } catch (error) {
      await Promise.all(copies.map((c) => rm(c.dir, { recursive: true, force: true })))
      throw error
    }
    const skills: Skill[] = []
    for (const copy of copies) {
      const target = join(this.dir, copy.name)
      const old = `${copy.dir}-old`
      await rename(target, old).catch(() => undefined)
      await rename(copy.dir, target)
      await rm(old, { recursive: true, force: true })
      skills.push(await this.#save(copy.name, copy.source))
    }
    return skills
  }

  async #save(name: string, source: SkillSource): Promise<Skill> {
    const updatedAt = new Date().toISOString()
    this.db
      .insert(skillsTable)
      .values({ userId: this.userId, name, source, updatedAt })
      .onConflictDoUpdate({
        target: [skillsTable.userId, skillsTable.name],
        set: { source, updatedAt },
      })
      .run()
    const skill = await this.#toSkill(this.#row(name))
    this.events.publish({ type: 'skill.updated', userId: this.userId, skill })
    return skill
  }

  /** Staging folder next to the library, so that the final move is a rename. */
  async #staging(): Promise<string> {
    await mkdir(this.dir, { recursive: true })
    // Skill names never start with a dot: no collision with a skill's folder.
    return mkdtemp(join(this.dir, '.staging-'))
  }

  /** Shallow checkout of the source's ref in a temporary folder, removed afterwards. */
  async #withCheckout<T>(
    source: Pick<Extract<SkillSource, { type: 'git' }>, 'url' | 'ref'>,
    use: (checkout: string, commit: string) => Promise<T>,
  ): Promise<T> {
    const checkout = await this.#staging()
    try {
      const base = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...this.account().env }
      const env = { ...base, ...(await this.#authEnv(source.url, base)) }
      const git = (args: string[]) =>
        exec('git', args, { cwd: checkout, env, timeoutMs: 5 * 60_000 })
      try {
        await git(['init', '-q'])
        await git(['fetch', '-q', '--depth', '1', source.url, source.ref || 'HEAD'])
        await git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'])
      } catch (error) {
        if (!(error instanceof CommandError)) throw error
        throw badRequest(
          `Impossible de récupérer ${source.url}${source.ref ? ` (${source.ref})` : ''} : ${error.stderr.trim().split('\n').at(-1)}`,
        )
      }
      const commit = (await git(['rev-parse', 'HEAD'])).trim()
      return await use(checkout, commit)
    } finally {
      await rm(checkout, { recursive: true, force: true })
    }
  }

  /**
   * Token of the forge (settings, environment, then `gh`/`glab`) as an HTTP header of git, for
   * private repositories. Passed through `GIT_CONFIG_*`, never on the command line.
   */
  async #authEnv(url: string, base: NodeJS.ProcessEnv): Promise<Record<string, string>> {
    const host = httpsHost(url)
    if (!host) return {}
    const settings = this.settings()
    const gitlab = new URL(gitlabInstance(settings))
    let header: string | undefined
    if (host === 'github.com') {
      const credentials = await githubCredentials(settings, this.account())
      if (credentials) header = basic(`x-access-token:${credentials.token}`)
    } else if (host === gitlab.host) {
      const credentials = await gitlabCredentials(settings, gitlab.host, this.account())
      if (credentials) header = basic(`oauth2:${credentials.token}`)
    }
    if (!header) return {}
    const count = Number(base.GIT_CONFIG_COUNT) || 0
    return {
      GIT_CONFIG_COUNT: String(count + 1),
      [`GIT_CONFIG_KEY_${count}`]: `http.https://${host}/.extraHeader`,
      [`GIT_CONFIG_VALUE_${count}`]: `Authorization: ${header}`,
    }
  }

  #checkFree(names: string[]) {
    const existing = new Set(this.#names())
    const seen = new Set<string>()
    for (const name of names) {
      if (existing.has(name)) throw conflict(`Un skill « ${name} » existe déjà`)
      if (seen.has(name)) throw badRequest(`Plusieurs skills s’appellent « ${name} »`)
      seen.add(name)
    }
  }

  #names(): string[] {
    return this.db
      .select({ name: skillsTable.name })
      .from(skillsTable)
      .where(this.#mine())
      .all()
      .map((row) => row.name)
  }

  /** Rows of this library, or its skill of this name. */
  #mine(name?: string) {
    const library = eq(skillsTable.userId, this.userId)
    return name === undefined ? library : and(library, eq(skillsTable.name, name))
  }

  #row(name: string): Row {
    const row = this.db.select().from(skillsTable).where(this.#mine(name)).get()
    if (!row) throw notFound(`Skill « ${name} »`)
    return row
  }

  /** The description is read from `SKILL.md`, the only place it is stored. */
  async #toSkill(row: Row): Promise<Skill> {
    let description = ''
    try {
      description = (await readSkillDir(join(this.dir, row.name))).description
    } catch {
      // Folder removed or file broken by hand: the skill stays listed, to delete it.
    }
    return {
      name: row.name,
      description,
      source: row.source,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }

  #serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task)
    this.#queue = result.catch(() => undefined)
    return result
  }
}

export const archiveTooLarge = () =>
  new HttpError(
    413,
    `Archive trop volumineuse (${MAX_SKILL_ARCHIVE_SIZE / 1024 / 1024} Mo maximum)`,
  )

function gitSource(body: GitSkillsBody): Extract<SkillSource, { type: 'git' }> {
  const url = body.url.trim()
  const ref = (body.ref ?? '').trim()
  // Leading dash: git would read an option.
  if (!url || url.startsWith('-')) throw badRequest('URL de dépôt invalide')
  if (ref.startsWith('-')) throw badRequest('Ref git invalide')
  return { type: 'git', url, ref, path: cleanPath(body.path ?? ''), commit: '' }
}

/** Folder of a repository, without leading or trailing slashes; `..` is refused. */
function cleanPath(path: string): string {
  const segments = path
    .trim()
    .replaceAll('\\', '/')
    .split('/')
    .filter((s) => s && s !== '.')
  if (segments.includes('..')) throw badRequest(`Dossier invalide : ${path}`)
  return segments.join('/')
}

/** Real folder of the checkout, refused when it is missing or a symbolic link. */
async function subfolder(checkout: string, path: string): Promise<string> {
  const dir = resolve(checkout, path)
  if (dir !== checkout && !dir.startsWith(checkout + sep)) {
    throw badRequest(`Dossier invalide : ${path}`)
  }
  const stats = await lstat(dir).catch(() => undefined)
  if (!stats?.isDirectory()) throw badRequest(`Dossier « ${path} » introuvable dans le dépôt`)
  return dir
}

/** Host of an HTTPS URL, or of an SSH URL that git rewrites to HTTPS (github.com, GitLab). */
function httpsHost(url: string): string | undefined {
  const scp = /^git@([^:/]+):/.exec(url)
  if (scp) return scp[1]
  if (!URL.canParse(url)) return undefined
  const parsed = new URL(url)
  return parsed.protocol === 'https:' || parsed.protocol === 'ssh:' ? parsed.host : undefined
}

const basic = (credentials: string) => `Basic ${Buffer.from(credentials).toString('base64')}`
