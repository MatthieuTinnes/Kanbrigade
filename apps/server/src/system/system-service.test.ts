import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_WORKFLOW,
  SystemReport,
  type AgentRun,
  type Preview,
  type Project,
  type Ticket,
  type UserSummary,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Workspaces } from '../projects/workspaces.js'
import { parseDu } from './disk-usage.js'
import { SystemService, type SystemDeps } from './system-service.js'

const log = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger
const root = mkdtempSync(join(tmpdir(), 'kanbrigade-system-'))
const dataDir = join(root, 'data')
const origin = join(root, 'origin')
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd })

const project = {
  id: 'p1',
  name: 'Projet 1',
  status: 'ready',
  repoUrl: origin,
  defaultBranch: 'main',
  workflow: DEFAULT_WORKFLOW,
} as Project
// Owned by a user who no longer exists, with nothing on disk.
const other = { ...project, id: 'p2', name: 'Projet 2' } as Project
const ticket = (id: number, status: Ticket['status']) =>
  ({
    id,
    slug: `t${id}`,
    title: `Ticket ${id}`,
    status,
    updatedAt: '2026-11-01T00:00:00.000Z',
  }) as Ticket
const tickets = [ticket(1, 'dev'), ticket(2, 'done'), ticket(3, 'done'), ticket(4, 'review')]
const MB = 1024 * 1024

let workspaces: Workspaces
let system: SystemService
let cleaned: string[]
let deps: SystemDeps

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', origin])
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'init')
  workspaces = new Workspaces(join(dataDir, 'repos'), join(dataDir, 'worktrees'))
  await workspaces.clone(project)
  for (const t of tickets) {
    const { dir } = await workspaces.ensureWorktree(project, t)
    writeFileSync(join(dir, 'big.bin'), Buffer.alloc(t.id * MB, 1))
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'work')
  }
  // Ticket 3 has uncommitted changes, ticket 9 no longer exists.
  writeFileSync(join(workspaces.worktreeDir(project.id, tickets[2]!), 'draft.txt'), 'wip\n')
  mkdirSync(join(dataDir, 'worktrees', 'p1', 'ticket-9-gone'))
  mkdirSync(join(dataDir, 'tools', 'android'), { recursive: true })
  writeFileSync(join(dataDir, 'tools', 'android', 'sdk.bin'), Buffer.alloc(2 * MB, 1))
  writeFileSync(join(dataDir, 'kanbrigade.db'), Buffer.alloc(MB, 1))

  cleaned = []
  deps = {
    config: {
      dataDir,
      toolsDir: join(dataDir, 'tools'),
      dbFile: join(dataDir, 'kanbrigade.db'),
      migrationsDir: join(root, 'no-migrations'),
      internalUrl: 'http://127.0.0.1:3000',
    },
    settings: { instance: () => ({ parallelism: 3 }) as never },
    projects: {
      list: () => [project, other],
      ownerOf: (id) => ({ p1: 'alice', p2: 'gone' })[id],
    },
    users: {
      list: () => [{ id: 'alice', login: 'alice', name: 'Alice' }] as UserSummary[],
    },
    tickets: { list: async () => tickets },
    workspaces,
    runs: {
      list: (filter) =>
        [
          { projectId: 'p1', ticketId: 4, status: 'running' },
          { projectId: 'p2', ticketId: 1, status: 'queued' },
          { projectId: 'p2', ticketId: 2, status: 'waiting_input' },
        ].filter(
          (r) =>
            (filter?.projectId === undefined || r.projectId === filter.projectId) &&
            (filter?.ticketId === undefined || r.ticketId === filter.ticketId),
        ) as AgentRun[],
    },
    usage: { runCountsByOwner: () => new Map([['alice', 7]]) },
    chat: { openSessions: () => 2, openSessionProjects: () => ['p1', 'p2'] },
    previews: {
      list: () =>
        [
          { projectId: 'p2', ticketId: 1, status: 'running' },
          { projectId: 'p1', ticketId: 2, status: 'stopped' },
        ] as Preview[],
      get: (projectId, ticketId) => ({ projectId, ticketId, status: 'stopped' }) as Preview,
    },
    browser: { stats: () => ({ running: false, tabs: 0 }) },
    forge: { pollStatus: () => ({ tracked: 2, lastAt: '2026-11-08T12:00:00.000Z' }) },
    automations: { pollStatus: () => ({}) },
    cleaner: {
      status: () => ({ removed: 0 }),
      removableAt: () => Date.parse('2026-11-01T01:00:00.000Z'),
      clean: async (projectId) => {
        cleaned.push(projectId)
        return 2
      },
    },
    harnesses: { list: () => [] },
    clis: { list: () => [] },
    devTools: {
      list: () => [
        { id: 'android-sdk', status: 'ready', targetVersion: '17', system: false, sizeBytes: 42 },
      ],
    },
    log,
  }
  system = new SystemService(deps)
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('SystemService', () => {
  it('has no storage before the first scan', async () => {
    const report = SystemReport.parse(await system.report())
    expect(report.storage).toBeNull()
    expect(report.volumes[0]).toMatchObject({ role: 'data', path: dataDir })
    expect(report.activity.runs).toEqual({ running: 1, queued: 1, waitingInput: 1, parallelism: 3 })
    expect(report.activity.previews).toBe(1)
    expect(report.activity.users).toEqual([
      {
        userId: 'alice',
        name: 'Alice',
        running: 1,
        queued: 0,
        waitingInput: 0,
        previews: 0,
        chatSessions: 1,
        totalRuns: 7,
      },
      {
        userId: 'gone',
        name: 'gone',
        running: 0,
        queued: 1,
        waitingInput: 1,
        previews: 1,
        chatSessions: 1,
        totalRuns: 0,
      },
    ])
    expect(report.tools).toEqual([
      expect.objectContaining({ key: 'devTool:android-sdk', sizeBytes: 42 }),
    ])
  })

  it('measures the data by category and by project', async () => {
    const scan = await system.scan()

    const bytes = Object.fromEntries(scan.categories.map((c) => [c.id, c.bytes]))
    expect(bytes.worktrees).toBeGreaterThanOrEqual(10 * MB)
    expect(bytes.tools).toBeGreaterThanOrEqual(2 * MB)
    expect(bytes.other).toBeGreaterThanOrEqual(MB)
    expect(scan.categories.find((c) => c.id === 'other')!.entries[0]!.name).toBe('kanbrigade.db')

    const usage = scan.projects.find((p) => p.projectId === 'p1')
    expect(usage?.userId).toBe('alice')
    expect(scan.projects.find((p) => p.projectId === 'p2')).toMatchObject({
      userId: 'gone',
      totalBytes: 0,
    })
    const states = Object.fromEntries(usage!.worktrees.map((w) => [w.ticketId, w]))
    expect(states[1]).toMatchObject({ state: 'open', column: 'dev' })
    expect(states[2]).toMatchObject({ state: 'done', dirty: false })
    expect(states[3]).toMatchObject({ state: 'done', dirty: true })
    expect(states[4]).toMatchObject({ state: 'running' })
    expect(states[9]).toMatchObject({ state: 'orphan' })
    // Done and orphan worktrees: tickets 2 and 3.
    expect(usage!.reclaimableBytes).toBeGreaterThanOrEqual(5 * MB)
    expect(usage!.reclaimableBytes).toBeLessThan(6 * MB)

    expect(scan.users).toEqual([
      {
        userId: 'alice',
        name: 'Alice',
        projectCount: 1,
        repoBytes: usage!.repoBytes,
        worktreeBytes: usage!.worktreeBytes,
        previewBytes: usage!.previewBytes,
        apkBytes: usage!.apkBytes,
        totalBytes: usage!.totalBytes,
        reclaimableBytes: usage!.reclaimableBytes,
      },
      expect.objectContaining({ userId: 'gone', name: 'gone', projectCount: 1, totalBytes: 0 }),
    ])

    expect((await system.report()).storage).toEqual(scan)
  })

  it('measures a project whose clone failed without reading its tickets', async () => {
    // What a failed clone leaves: a partial clone, and tickets the service refuses to read.
    const failed = { ...project, id: 'p3', name: 'Projet 3', status: 'error' } as Project
    mkdirSync(join(dataDir, 'repos', 'p3'), { recursive: true })
    writeFileSync(join(dataDir, 'repos', 'p3', 'pack.bin'), Buffer.alloc(MB, 1))
    const scanner = new SystemService({
      ...deps,
      projects: { list: () => [project, failed], ownerOf: () => 'alice' },
      tickets: {
        list: (projectId) => {
          // Like `TicketService.list`, which throws before returning a promise.
          if (projectId === 'p3') throw new Error('projectNotCloned')
          return Promise.resolve(tickets)
        },
      },
    })

    const scan = await scanner.scan()
    const usage = scan.projects.find((p) => p.projectId === 'p3')
    expect(usage).toMatchObject({ reclaimableBytes: 0, worktrees: [] })
    expect(usage!.repoBytes).toBeGreaterThanOrEqual(MB)
    expect(scan.projects.find((p) => p.projectId === 'p1')!.worktrees).toHaveLength(5)
  })

  it('shares a scan already running', () => {
    expect(system.scan()).toBe(system.scan())
  })

  it('cleans up a known project only', async () => {
    expect(await system.clean('p1')).toBe(2)
    expect(cleaned).toEqual(['p1'])
    await expect(system.clean('nope')).rejects.toThrow('not found')
  })
})

describe('parseDu', () => {
  it('keys the sizes by path relative to the root', () => {
    const sizes = parseDu('8\t/d/a/b\n12\t/d/a\n20\t/d\nnoise\n', '/d')
    expect([...sizes]).toEqual([
      ['a/b', 8192],
      ['a', 12288],
      ['', 20480],
    ])
  })
})
