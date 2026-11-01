import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SkillInstaller } from './skill-installer.js'

let dir: string
let library: string
let repo: string
let worktree: string
let installer: SkillInstaller

function write(root: string, path: string, content: string) {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd }).toString()

const status = (cwd: string) => git(cwd, 'status', '--porcelain', '--untracked-files=all')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kanbrigade-skill-install-'))
  library = join(dir, 'skills')
  for (const name of ['pdf', 'review-checklist', 'docx']) {
    write(library, `${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${name}\n---\n`)
  }
  write(library, 'pdf/scripts/fill.sh', 'echo fill')
  repo = join(dir, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  write(repo, 'README.md', '# Repo')
  write(repo, '.claude/skills/docx/SKILL.md', '---\nname: docx\ndescription: the repo one\n---\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  worktree = join(dir, 'worktree')
  git(repo, 'worktree', 'add', '-q', '-b', 'ticket/1-test', worktree)
  installer = new SkillInstaller(library)
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('SkillInstaller', () => {
  it('installs the skills where the harness reads them, ignored by git', async () => {
    const result = await installer.install(worktree, {
      names: ['pdf'],
      skillDirs: ['.claude/skills'],
    })
    expect(result).toEqual({ installed: ['.claude/skills/pdf'], shadowed: [] })
    expect(readFileSync(join(worktree, '.claude/skills/pdf/scripts/fill.sh'), 'utf8')).toBe(
      'echo fill',
    )
    expect(status(worktree)).toBe('')
    // `git add -A` of the dev agent does not take them.
    git(worktree, 'add', '-A')
    expect(git(worktree, 'diff', '--cached', '--name-only')).toBe('')
  })

  it('never overwrites a skill of the repository with the same name', async () => {
    const result = await installer.install(worktree, {
      names: ['docx', 'pdf'],
      skillDirs: ['.opencode/skills', '.claude/skills'],
    })
    expect(result).toEqual({
      installed: ['.opencode/skills/pdf'],
      shadowed: [{ name: 'docx', path: '.claude/skills/docx' }],
    })
    expect(existsSync(join(worktree, '.opencode/skills/docx'))).toBe(false)
    expect(readFileSync(join(worktree, '.claude/skills/docx/SKILL.md'), 'utf8')).toContain(
      'the repo one',
    )
    expect(status(worktree)).toBe('')
  })

  it('swaps the skills of the previous role for those of the next one', async () => {
    await installer.install(worktree, { names: ['pdf'], skillDirs: ['.agents/skills'] })
    const result = await installer.install(worktree, {
      names: ['review-checklist'],
      skillDirs: ['.claude/skills'],
    })
    expect(result.installed).toEqual(['.claude/skills/review-checklist'])
    expect(existsSync(join(worktree, '.agents/skills/pdf'))).toBe(false)
    expect(existsSync(join(worktree, '.claude/skills/review-checklist/SKILL.md'))).toBe(true)
    // The repository's skill stays.
    expect(existsSync(join(worktree, '.claude/skills/docx/SKILL.md'))).toBe(true)
    expect(status(worktree)).toBe('')

    await installer.remove(worktree)
    expect(existsSync(join(worktree, '.claude/skills/review-checklist'))).toBe(false)
    expect(existsSync(join(worktree, '.claude/skills/docx/SKILL.md'))).toBe(true)
  })

  it('keeps the other folders when asked, for a checkout shared by several harnesses', async () => {
    await installer.install(worktree, { names: ['pdf'], skillDirs: ['.claude/skills'] })
    await installer.install(worktree, {
      names: ['pdf'],
      skillDirs: ['.agents/skills'],
      keepOtherDirs: true,
    })
    expect(existsSync(join(worktree, '.claude/skills/pdf/SKILL.md'))).toBe(true)
    expect(existsSync(join(worktree, '.agents/skills/pdf/SKILL.md'))).toBe(true)
    // Reinstalled in the same folder: replaced, not shadowed by the earlier copy.
    const again = await installer.install(worktree, {
      names: ['pdf'],
      skillDirs: ['.agents/skills'],
      keepOtherDirs: true,
    })
    expect(again).toEqual({ installed: ['.agents/skills/pdf'], shadowed: [] })
  })

  it('survives a forced checkout and a git clean', async () => {
    await installer.install(worktree, { names: ['pdf'], skillDirs: ['.claude/skills'] })
    git(worktree, 'checkout', '--quiet', '--force', '--detach', 'main')
    git(worktree, 'clean', '-fdq')
    expect(existsSync(join(worktree, '.claude/skills/pdf/SKILL.md'))).toBe(true)
  })

  it('leaves a skill the repository tracks since its installation', async () => {
    await installer.install(worktree, { names: ['pdf'], skillDirs: ['.claude/skills'] })
    git(worktree, 'add', '-f', '.claude/skills/pdf')
    git(worktree, 'commit', '-q', '-m', 'commit the skill')
    await installer.remove(worktree)
    expect(existsSync(join(worktree, '.claude/skills/pdf/SKILL.md'))).toBe(true)
  })

  it('excludes the paths once, in the clone shared by its worktrees', async () => {
    await installer.install(worktree, { names: ['pdf'], skillDirs: ['.claude/skills'] })
    await installer.install(worktree, { names: ['pdf'], skillDirs: ['.claude/skills'] })
    const exclude = readFileSync(join(repo, '.git/info/exclude'), 'utf8')
    expect(exclude.match(/^\/\.claude\/skills\/pdf\/$/gm)).toHaveLength(1)
  })
})
