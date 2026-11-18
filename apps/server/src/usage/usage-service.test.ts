import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../db/client.js'
import { agentRuns, conversations, conversationUsage, projects } from '../db/schema.js'
import { UsageService } from './usage-service.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-usage-'))
let db: Db
let usage: UsageService

const agents = { spec: 'claude', dev: 'claude', review: 'claude' } as const

function run(id: string, values: Partial<typeof agentRuns.$inferInsert>) {
  db.insert(agentRuns)
    .values({
      id,
      projectId: 'a',
      ticketId: 1,
      ticketTitle: 'Ticket',
      agent: 'claude',
      mode: 'async',
      role: 'dev',
      status: 'succeeded',
      mcpToken: id,
      ...values,
    })
    .run()
}

beforeAll(() => {
  db = openDatabase({
    dbFile: join(dir, 'db.sqlite'),
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
  })
  usage = new UsageService(db)
  for (const [id, name] of [
    ['a', 'Alpha'],
    ['b', 'Beta'],
  ] as const) {
    db.insert(projects)
      .values({
        id,
        name,
        repoUrl: `/tmp/${id}`,
        forge: 'other',
        defaultAgents: agents,
        status: 'ready',
      })
      .run()
  }
  run('r1', {
    startedAt: '2026-03-10T10:00:00.000Z',
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 400,
    costUsd: 1,
    model: 'opus',
  })
  run('r2', {
    startedAt: '2026-03-10T22:30:00.000Z',
    inputTokens: 10,
    outputTokens: 5,
    costUsd: 0.5,
    role: 'review',
  })
  // No usage reported (sync mode): counted, but adds nothing to the tokens.
  run('r3', { startedAt: '2026-03-12T08:00:00.000Z', mode: 'sync', ticketId: 2, costUsd: 2 })
  // Still queued: no start date, filed under its creation.
  run('r4', {
    projectId: 'b',
    createdAt: '2026-03-11T09:00:00.000Z',
    status: 'queued',
    ticketId: 3,
    inputTokens: 1000,
    outputTokens: 1,
  })
  // Other owners: runs of every status count, those of a deleted project go with it.
  for (const [id, userId] of [
    ['c', 'u2'],
    ['d', 'u3'],
  ] as const) {
    db.insert(projects)
      .values({
        id,
        name: id,
        userId,
        repoUrl: `/tmp/${id}`,
        forge: 'other',
        defaultAgents: agents,
        status: 'ready',
      })
      .run()
  }
  run('o1', { projectId: 'c', startedAt: '2026-01-01T10:00:00.000Z' })
  run('o2', { projectId: 'c', status: 'failed', startedAt: '2026-01-02T10:00:00.000Z' })
  run('o3', { projectId: 'c', status: 'queued', createdAt: '2026-01-03T10:00:00.000Z' })
  run('o4', { projectId: 'd', startedAt: '2026-01-04T10:00:00.000Z' })
  db.delete(projects).where(eq(projects.id, 'd')).run()
  db.insert(conversations)
    .values({
      id: 'c1',
      projectId: 'a',
      title: 'Chat',
      agent: 'claude',
      model: '',
      mcpToken: 'c1',
      costUsd: 0.25,
      updatedAt: '2026-03-12T12:00:00.000Z',
    })
    .run()
  for (const at of ['2026-03-11T12:00:00.000Z', '2026-03-12T12:00:00.000Z']) {
    db.insert(conversationUsage)
      .values({
        conversationId: 'c1',
        projectId: 'a',
        agent: 'claude',
        model: '',
        inputTokens: 20,
        outputTokens: 10,
        at,
      })
      .run()
  }
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

const period = { from: '2026-03-10T00:00:00.000Z', to: '2026-03-13T00:00:00.000Z' }

describe('usage-service', () => {
  it('sums runs and chat, and keeps unknown details unknown', () => {
    const stats = usage.stats({ ...period, projectId: 'a' })
    expect(stats.totals).toEqual({
      tokens: { input: 150, output: 75, cacheRead: 400 },
      costUsd: 3.75,
      runs: 3,
      runsWithoutUsage: 1,
    })
    expect(stats.bySource).toEqual([
      { source: 'run', tokens: { input: 110, output: 55, cacheRead: 400 }, costUsd: 3.5, runs: 3 },
      { source: 'chat', tokens: { input: 40, output: 20 }, costUsd: 0.25, runs: 0 },
    ])
  })

  it('files tokens by local day, with empty days at zero', () => {
    const stats = usage.stats({ ...period, projectId: 'a' })
    expect(stats.byDay.map((d) => [d.day, d.tokens.input, d.costUsd])).toEqual([
      ['2026-03-10', 110, 1.5],
      ['2026-03-11', 20, 0],
      ['2026-03-12', 20, 2.25],
    ])
    const empty = usage.stats({ from: '2026-03-01T00:00:00.000Z', to: '2026-03-04T00:00:00.000Z' })
    expect(empty.byDay).toHaveLength(3)
    expect(empty.byDay.every((d) => d.tokens.input === 0 && d.costUsd === 0)).toBe(true)
    expect(empty.totals.runs).toBe(0)
  })

  it('groups the days by the time zone', () => {
    const stats = usage.stats({ ...period, projectId: 'a', tz: 120 })
    // r2 started at 22:30 UTC: already the 11th at UTC+2.
    expect(stats.byDay.map((d) => [d.day, d.tokens.input])).toEqual([
      ['2026-03-10', 100],
      ['2026-03-11', 30],
      ['2026-03-12', 20],
      ['2026-03-13', 0], // the period ends at 02:00 there
    ])
  })

  it('bounds the period: start inclusive, end exclusive', () => {
    const stats = usage.stats({
      from: '2026-03-10T22:30:00.000Z',
      to: '2026-03-12T08:00:00.000Z',
      projectId: 'a',
    })
    expect(stats.totals.runs).toBe(1)
    expect(stats.totals.tokens.input).toBe(10 + 20)
  })

  it('filters by project and lists the others', () => {
    const all = usage.stats(period)
    expect(all.byProject.map((p) => [p.name, p.tokens.input])).toEqual([
      ['Beta', 1000],
      ['Alpha', 150],
    ])
    expect(usage.stats({ ...period, projectId: 'b' }).byProject).toHaveLength(1)
  })

  it('groups by profile, model and ticket, sorted by input and output', () => {
    const stats = usage.stats({ ...period, projectId: 'a' })
    expect(stats.byProfile.map((p) => [p.source, p.profile, p.runs])).toEqual([
      ['run', 'dev', 2],
      ['chat', 'chat', 0],
      ['run', 'review', 1],
    ])
    expect(stats.byModel.map((m) => [m.agent, m.model])).toEqual([
      ['claude', 'opus'],
      ['claude', ''],
    ])
    expect(stats.topTickets.map((t) => [t.ticketId, t.runs])).toEqual([
      [1, 2],
      [2, 1],
    ])
  })

  it('counts every run of each owner since the start', () => {
    const counts = usage.runCountsByOwner()
    expect(counts.get('u2')).toBe(3)
    expect(counts.get('u3')).toBeUndefined()
    expect(counts.get('default')).toBe(4)
  })

  it('defaults to the last 30 days', () => {
    const stats = usage.stats()
    expect(stats.byDay).toHaveLength(31)
    expect(stats.totals.runs).toBe(0)
  })
})
