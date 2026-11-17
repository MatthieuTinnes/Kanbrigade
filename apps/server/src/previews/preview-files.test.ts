import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writePreviewFiles } from './preview-files.js'

let dir: string
let repo: string
let worktree: string

function write(root: string, path: string, content: string) {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd }).toString()

const status = (cwd: string) => git(cwd, 'status', '--porcelain', '--untracked-files=all')
const read = (path: string) => readFileSync(join(worktree, path), 'utf8')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kanbrigade-preview-files-'))
  repo = join(dir, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  write(repo, '.env.example', 'DATABASE_URL=\n')
  write(repo, 'apps/api/config.json', '{}')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  worktree = join(dir, 'worktree')
  git(repo, 'worktree', 'add', '-q', '-b', 'ticket/1-test', worktree)
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('writePreviewFiles', () => {
  it('writes the files under the repository root, out of git', async () => {
    const result = await writePreviewFiles(worktree, [
      { path: '.env', content: 'DATABASE_URL=file:./dev.db\n' },
      { path: 'apps/web/.env.local', content: 'VITE_API=/api\n' },
    ])

    expect(result).toEqual({ written: ['.env', 'apps/web/.env.local'], skipped: [] })
    expect(read('.env')).toBe('DATABASE_URL=file:./dev.db\n')
    expect(read('apps/web/.env.local')).toBe('VITE_API=/api\n')
    expect(statSync(join(worktree, '.env')).mode & 0o777).toBe(0o600)
    // Neither the ticket's worktree nor the clone sees them, and `git add -A` leaves them out.
    expect(status(worktree)).toBe('')
    expect(status(repo)).toBe('')
    git(worktree, 'add', '-A')
    expect(git(worktree, 'diff', '--cached', '--name-only')).toBe('')
    const exclude = readFileSync(join(repo, '.git/info/exclude'), 'utf8')
    expect(exclude).toContain('/.env\n')
    expect(exclude).toContain('/apps/web/.env.local\n')
  })

  it('never overwrites a tracked file or one created by someone else', async () => {
    write(worktree, '.env', 'MINE=1\n')
    const result = await writePreviewFiles(worktree, [
      { path: '.env', content: 'DATABASE_URL=x\n' },
      { path: 'apps/api/config.json', content: '{"secret":1}' },
    ])

    expect(result.written).toEqual([])
    expect(result.skipped).toEqual([
      { path: '.env', reason: 'fichier déjà présent dans le worktree' },
      { path: 'apps/api/config.json', reason: 'fichier versionné dans le dépôt' },
    ])
    expect(read('.env')).toBe('MINE=1\n')
    expect(read('apps/api/config.json')).toBe('{}')
  })

  it('rewrites its own file with the new content, unless it was changed since', async () => {
    await writePreviewFiles(worktree, [{ path: '.env', content: 'A=1\n' }])
    expect(await writePreviewFiles(worktree, [{ path: '.env', content: 'A=2\n' }])).toEqual({
      written: ['.env'],
      skipped: [],
    })
    expect(read('.env')).toBe('A=2\n')

    write(worktree, '.env', 'A=edited\n')
    const result = await writePreviewFiles(worktree, [{ path: '.env', content: 'A=3\n' }])
    expect(result.written).toEqual([])
    expect(read('.env')).toBe('A=edited\n')
  })

  it('never writes through a symbolic link that leaves the worktree', async () => {
    const outside = join(dir, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(worktree, 'link'))
    const result = await writePreviewFiles(worktree, [{ path: 'link/.env', content: 'A=1\n' }])

    expect(result.written).toEqual([])
    expect(result.skipped[0]?.path).toBe('link/.env')
    expect(() => readFileSync(join(outside, '.env'))).toThrow()
  })
})
