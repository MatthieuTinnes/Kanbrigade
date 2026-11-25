import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_WORKFLOW,
  ticketBranch,
  type AgentRun,
  type Project,
  type Ticket,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { EventBus } from '../events/event-bus.js'
import { processesIn } from '../lib/processes.js'
import { DONE_GRACE_MS, WorktreeCleaner } from './worktree-cleaner.js'
import { Workspaces } from './workspaces.js'

const log = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger
const root = mkdtempSync(join(tmpdir(), 'kanbrigade-cleaner-'))
const origin = join(root, 'origin')
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd })
    .toString()
    .trim()

execFileSync('git', ['init', '-q', '-b', 'main', origin])
git(origin, 'commit', '-q', '--allow-empty', '-m', 'init')

const project = {
  id: 'p1',
  status: 'ready',
  repoUrl: origin,
  defaultBranch: 'main',
  workflow: DEFAULT_WORKFLOW,
} as Project
const NOW = Date.parse('2026-11-08T12:00:00Z')
const LONG_AGO = new Date(NOW - DONE_GRACE_MS - 1).toISOString()

function ticket(id: number, patch: Partial<Ticket> = {}): Ticket {
  return {
    id,
    slug: `ticket-${id}`,
    title: `Ticket ${id}`,
    status: 'done',
    updatedAt: LONG_AGO,
    ...patch,
  } as Ticket
}

let workspaces: Workspaces
let events: EventBus
let tickets: Ticket[]
let activeRuns: Pick<AgentRun, 'projectId' | 'ticketId'>[]
let stopped: number[]
/** Tickets with a preview state folder (Python virtualenv), and those whose preview runs. */
let states: Set<number>
let previewing: Set<number>
let cleaner: WorktreeCleaner

beforeEach(async () => {
  const dataDir = mkdtempSync(join(root, 'data-'))
  workspaces = new Workspaces(join(dataDir, 'repos'), join(dataDir, 'worktrees'))
  await workspaces.clone(project)
  events = new EventBus()
  tickets = []
  activeRuns = []
  stopped = []
  states = new Set()
  previewing = new Set()
  cleaner = new WorktreeCleaner(
    { list: () => [project] },
    { list: async () => tickets },
    {
      list: (filter) => activeRuns.filter((r) => r.ticketId === filter?.ticketId) as AgentRun[],
      stopTicket: async (_projectId, ticketId) => {
        stopped.push(ticketId)
        activeRuns = activeRuns.filter((r) => r.ticketId !== ticketId)
      },
    },
    workspaces,
    {
      get: (projectId, ticketId) => ({
        projectId,
        ticketId,
        status: previewing.has(ticketId) ? 'running' : 'stopped',
      }),
      stateTickets: async () => [...states],
      removeState: async (_projectId, ticketId) => {
        previewing.delete(ticketId)
        states.delete(ticketId)
      },
    },
    events,
    log,
  )
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Worktree of the ticket with one commit on its branch. */
async function worktreeWithCommit(t: Ticket): Promise<string> {
  const { dir } = await workspaces.ensureWorktree(project, t)
  writeFileSync(join(dir, `${t.slug}.txt`), 'done\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'work')
  return dir
}

const repo = () => workspaces.repoDir(project.id)
const hasBranch = (branch: string) => git(repo(), 'branch', '--list', branch) !== ''

describe('WorktreeCleaner', () => {
  it('removes the worktree of a done ticket and keeps its branch for a reopening', async () => {
    const t = ticket(1)
    tickets = [t]
    const dir = await worktreeWithCommit(t)
    states.add(1)

    await cleaner.sweep(NOW)

    expect(existsSync(dir)).toBe(false)
    expect(states.has(1)).toBe(false)
    expect(hasBranch(ticketBranch(t))).toBe(true)
    // Moved back out of Done: the worktree comes back with its commits.
    const again = await workspaces.ensureWorktree(project, { ...t, branch: ticketBranch(t) })
    expect(existsSync(join(again.dir, 'ticket-1.txt'))).toBe(true)
  })

  it('removes the worktree of an archived ticket without waiting', async () => {
    const t = ticket(1, { updatedAt: new Date(NOW).toISOString(), archivedAt: LONG_AGO })
    tickets = [t]
    const dir = await worktreeWithCommit(t)

    await cleaner.sweep(NOW)

    expect(existsSync(dir)).toBe(false)
  })

  it('counts the grace from the arrival in Done', async () => {
    const t = ticket(1, { updatedAt: LONG_AGO, doneAt: new Date(NOW - 60_000).toISOString() })
    tickets = [t]
    const dir = await worktreeWithCommit(t)

    await cleaner.sweep(NOW)

    expect(existsSync(dir)).toBe(true)
  })

  it('keeps the worktrees still in use or with uncommitted changes', async () => {
    const recent = ticket(1, { updatedAt: new Date(NOW - 60_000).toISOString() })
    const inReview = ticket(2, { status: 'review' })
    const running = ticket(3)
    const dirty = ticket(4)
    const previewed = ticket(5)
    tickets = [recent, inReview, running, dirty, previewed]
    activeRuns = [{ projectId: project.id, ticketId: 3 }]
    previewing = new Set([5])
    const dirs: string[] = []
    for (const t of tickets) dirs.push(await worktreeWithCommit(t))
    writeFileSync(join(dirs[3]!, 'draft.txt'), 'not committed\n')
    states = new Set([1, 2, 3, 4, 5])

    await cleaner.sweep(NOW)

    for (const dir of dirs) expect(existsSync(dir)).toBe(true)
    expect([...states]).toEqual([1, 2, 3, 4, 5])
  })

  it('removes the preview state of a done ticket without worktree', async () => {
    tickets = [ticket(1), ticket(2, { status: 'dev' })]
    states = new Set([1, 2])

    await cleaner.sweep(NOW)

    expect([...states]).toEqual([2])
  })

  it('removes the worktree and the branch of a deleted ticket, after stopping its runs', async () => {
    const t = ticket(5, { status: 'dev' })
    tickets = [t]
    activeRuns = [{ projectId: project.id, ticketId: 5 }]
    const dir = await worktreeWithCommit(t)
    writeFileSync(join(dir, 'draft.txt'), 'not committed\n')
    states.add(5)
    previewing.add(5)

    tickets = []
    events.publish({ type: 'ticket.deleted', projectId: project.id, ticketId: 5 })
    await cleaner.stop()

    expect(stopped).toEqual([5])
    expect(existsSync(dir)).toBe(false)
    expect(hasBranch(ticketBranch(t))).toBe(false)
    expect(states.has(5)).toBe(false)
    expect(previewing.has(5)).toBe(false)
  })

  it('removes the orphan worktrees and preview states left by tickets deleted earlier', async () => {
    const t = ticket(6, { status: 'dev' })
    const dir = await worktreeWithCommit(t)
    states = new Set([6, 9])

    await cleaner.sweep(NOW)

    expect(existsSync(dir)).toBe(false)
    expect(hasBranch(ticketBranch(t))).toBe(false)
    expect(states.size).toBe(0)
  })

  it('reports the last sweep and how many worktrees it removed', async () => {
    tickets = [ticket(1), ticket(2, { status: 'dev' })]
    await worktreeWithCommit(tickets[0]!)
    await worktreeWithCommit(tickets[1]!)
    expect(cleaner.status()).toEqual({ removed: 0 })

    await cleaner.sweep(NOW)

    expect(cleaner.status()).toMatchObject({ removed: 1, lastAt: expect.any(String) })
  })

  it('cleans a project on demand: no delay, uncommitted changes dropped, the rest kept', async () => {
    const recent = ticket(1, { updatedAt: new Date().toISOString() })
    const dirty = ticket(2)
    const running = ticket(3)
    const inDev = ticket(4, { status: 'dev' })
    tickets = [recent, dirty, running, inDev]
    activeRuns = [{ projectId: project.id, ticketId: 3 }]
    const dirs: string[] = []
    for (const t of tickets) dirs.push(await worktreeWithCommit(t))
    writeFileSync(join(dirs[1]!, 'draft.txt'), 'not committed\n')
    states = new Set([1, 4])

    expect(await cleaner.clean(project.id)).toBe(2)

    expect(dirs.map((dir) => existsSync(dir))).toEqual([false, false, true, true])
    expect(hasBranch(ticketBranch(dirty))).toBe(true)
    expect([...states]).toEqual([4])
  })
})

describe('WorktreeCleaner, folders left behind', () => {
  it('removes a folder git no longer knows, rewritten by a dev server after a removal', async () => {
    const t = ticket(1)
    tickets = [t]
    const dir = await worktreeWithCommit(t)
    git(repo(), 'worktree', 'remove', '--force', dir)
    mkdirSync(join(dir, 'apps/web/.vite/deps'), { recursive: true })
    writeFileSync(join(dir, 'apps/web/.vite/deps/_metadata.json'), '{}')

    await cleaner.sweep(NOW)

    expect(existsSync(dir)).toBe(false)
    expect(cleaner.status()).toMatchObject({ removed: 1, error: undefined })
    expect(hasBranch(ticketBranch(t))).toBe(true)
  })

  it.skipIf(process.platform !== 'linux')(
    'stops the processes still running in a worktree before removing it',
    async () => {
      const t = ticket(1)
      tickets = [t]
      const dir = await worktreeWithCommit(t)
      mkdirSync(join(dir, 'apps'))
      const server = spawn('sh', ['-c', 'while :; do sleep 0.1; done'], {
        cwd: join(dir, 'apps'),
        stdio: 'ignore',
      })
      const exited = new Promise((resolve) => server.once('exit', resolve))

      await cleaner.sweep(NOW)

      expect(existsSync(dir)).toBe(false)
      await exited
      expect(await processesIn(dir)).toEqual([])
    },
  )

  it.skipIf(process.getuid?.() === 0)(
    'keeps sweeping the other worktrees when one cannot be removed, and reports it',
    async () => {
      tickets = [ticket(1), ticket(2)]
      const [stuck, other] = [
        await worktreeWithCommit(tickets[0]!),
        await worktreeWithCommit(tickets[1]!),
      ]
      // A read-only folder: neither git nor rm can empty it.
      mkdirSync(join(stuck, 'cache/sub'), { recursive: true })
      writeFileSync(join(stuck, 'cache/sub/file'), '')
      chmodSync(join(stuck, 'cache/sub'), 0o555)
      git(stuck, 'add', '.')
      git(stuck, 'commit', '-q', '-m', 'cache')

      try {
        await cleaner.sweep(NOW)

        expect(existsSync(other)).toBe(false)
        expect(existsSync(stuck)).toBe(true)
        expect(cleaner.status()).toMatchObject({ removed: 1, error: expect.any(String) })
      } finally {
        chmodSync(join(stuck, 'cache/sub'), 0o755)
      }
    },
  )
})

describe('Workspaces.ensureWorktree', () => {
  it('starts again from the remote branch when the local one is gone', async () => {
    const t = ticket(7, { status: 'dev' })
    const dir = await worktreeWithCommit(t)
    const branch = ticketBranch(t)
    git(dir, 'push', '-q', 'origin', branch)
    git(repo(), 'fetch', '-q', 'origin')
    await workspaces.removeWorktree(project.id, dir, { deleteBranch: true })
    expect(hasBranch(branch)).toBe(false)

    const again = await workspaces.ensureWorktree(project, { ...t, branch })

    expect(existsSync(join(again.dir, 'ticket-7.txt'))).toBe(true)
  })

  it('creates the worktrees of runs started at the same time on the same clone', async () => {
    // A `git` that logs the clone writes running while another one is: the lock file race only
    // fails now and then, the overlap shows every time.
    const shim = mkdtempSync(join(root, 'shim-'))
    const marks = join(shim, 'marks')
    const overlaps = join(shim, 'overlaps.log')
    const realGit = execFileSync('which', ['git']).toString().trim()
    mkdirSync(marks)
    writeFileSync(
      join(shim, 'git'),
      `#!/bin/sh
case "$1" in
  fetch|worktree|branch)
    [ -n "$(ls '${marks}')" ] && echo "$*" >> '${overlaps}'
    touch '${marks}'/$$
    '${realGit}' "$@"; code=$?
    rm -f '${marks}'/$$
    exit $code;;
esac
exec '${realGit}' "$@"
`,
      { mode: 0o755 },
    )
    const path = process.env.PATH
    process.env.PATH = `${shim}:${path}`
    const started = Array.from({ length: 8 }, (_, i) => ticket(20 + i, { status: 'dev' }))

    try {
      const results = await Promise.allSettled([
        ...started.map((t) => workspaces.ensureWorktree(project, t)),
        workspaces.syncChatCheckout(project),
      ])

      expect(results.filter((r) => r.status === 'rejected')).toEqual([])
      expect(existsSync(overlaps) ? readFileSync(overlaps, 'utf8') : '').toBe('')
    } finally {
      process.env.PATH = path
    }
    for (const t of started) {
      expect(existsSync(join(workspaces.worktreeDir(project.id, t), '.git'))).toBe(true)
      expect(git(repo(), 'config', `branch.${ticketBranch(t)}.merge`)).toBe('refs/heads/main')
    }
  })

  it('gives the same worktree to a run and a preview of the ticket started together', async () => {
    const t = ticket(30, { status: 'dev' })

    const [a, b] = await Promise.all([
      workspaces.ensureWorktree(project, t),
      workspaces.ensureWorktree(project, t),
    ])

    expect(a).toEqual(b)
    expect(existsSync(join(a.dir, '.git'))).toBe(true)
  })

  it('retries once when another git process holds the config lock', async () => {
    const t = ticket(31, { status: 'dev' })
    const lock = join(repo(), '.git', 'config.lock')
    writeFileSync(lock, '')
    // The first attempt creates the branch then fails on the config: the lock goes away.
    const release = (async () => {
      while (!hasBranch(ticketBranch(t))) await new Promise((r) => setTimeout(r, 5))
      rmSync(lock)
    })()

    const { dir } = await workspaces.ensureWorktree(project, t)
    await release

    expect(existsSync(join(dir, '.git'))).toBe(true)
  })
})
