import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentRun, AuthSession, ProjectSummary, UserSummary } from '@kanbrigade/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentRunner } from '../agents/agent-runner.js'
import { buildApp, type App } from '../app.js'
import { fakeSso, loginAs, OIDC, testConfig } from '../auth/testing.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-users-'))
const repo = join(dir, 'repo')
let app: App
let alice = ''
let bob = ''

/** Agent that works until it is stopped: it holds its place in the queue. */
const busy: AgentRunner = {
  kind: 'claude',
  isReady: () => true,
  run: (ctx) =>
    new Promise((resolve) =>
      ctx.signal.addEventListener('abort', () => resolve({ summary: 'stopped' }), { once: true }),
    ),
}

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await read()
    if (ok(value)) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('timed out')
}

const as = (cookie: string) => ({
  get: (url: string) => app.inject({ url, headers: { cookie } }),
  send: (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie } }),
})

const idOf = async (cookie: string) =>
  (await as(cookie).get('/api/auth/session')).json<AuthSession>().user!.id

/** Creates a project and waits for its clone. */
async function project(cookie: string, name: string): Promise<ProjectSummary> {
  const created = await as(cookie).send('POST', '/api/projects', { repoUrl: repo, name })
  expect(created.statusCode).toBe(202)
  const { id } = created.json<ProjectSummary>()
  return until(
    async () => (await as(cookie).get(`/api/projects/${id}`)).json<ProjectSummary>(),
    (p) => p.status === 'ready',
  )
}

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'],
    { cwd: repo },
  )
  app = await buildApp(testConfig(join(dir, 'data'), { multiUser: true, oidc: OIDC }), {
    runners: [busy],
    oidc: fakeSso,
    localRepos: true,
  })
  await app.ready()
  alice = await loginAs(app, 'alice')
  bob = await loginAs(app, 'bob')
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('user administration', () => {
  it('lists the users for the admins only', async () => {
    const list = (await as(alice).get('/api/users')).json<UserSummary[]>()
    expect(list.map((u) => [u.login, u.role, u.disabled])).toEqual([
      ['alice', 'admin', false],
      ['bob', 'user', false],
    ])
    expect((await as(bob).get('/api/users')).statusCode).toBe(403)
  })

  it('keeps the installs of the shared tools for the admins', async () => {
    for (const url of [
      '/api/harnesses/claude/install',
      '/api/dev-tools/mise/install',
      '/api/forge-clis/github/install',
    ]) {
      expect((await as(bob).send('POST', url)).statusCode).toBe(403)
    }
    expect((await as(bob).send('DELETE', '/api/harnesses/claude')).statusCode).toBe(403)
  })

  it('disables a user: sessions closed, login refused, until enabled again', async () => {
    const bobId = await idOf(bob)
    const disabled = await as(alice).send('PATCH', `/api/users/${bobId}`, { disabled: true })
    expect(disabled.json<UserSummary>().disabled).toBe(true)
    expect((await as(bob).get('/api/projects')).statusCode).toBe(401)
    await expect(loginAs(app, 'bob')).rejects.toThrow(/authError=disabled/)

    await as(alice).send('PATCH', `/api/users/${bobId}`, { disabled: false })
    bob = await loginAs(app, 'bob')
    expect((await as(bob).get('/api/projects')).statusCode).toBe(200)
  })

  it('never lets an admin lock themselves out', async () => {
    const aliceId = await idOf(alice)
    expect(
      (await as(alice).send('PATCH', `/api/users/${aliceId}`, { disabled: true })).statusCode,
    ).toBe(409)
    expect((await as(alice).send('DELETE', `/api/users/${aliceId}`)).statusCode).toBe(409)
  })

  it('deletes a user with their projects, skills and HOME', async () => {
    const carol = await loginAs(app, 'carol')
    const carolId = await idOf(carol)
    const own = await project(carol, 'potager')
    await as(carol).send('POST', '/api/skills', {
      content: '---\nname: notes\ndescription: Notes\n---\n\nTake notes.\n',
    })
    const userDir = join(dir, 'data', 'users', carolId)
    expect(existsSync(join(userDir, 'home'))).toBe(true)
    expect(existsSync(join(dir, 'data', 'repos', own.id))).toBe(true)

    expect((await as(alice).send('DELETE', `/api/users/${carolId}`)).statusCode).toBe(204)
    expect((await as(alice).get('/api/users')).json<UserSummary[]>().map((u) => u.login)).toEqual([
      'alice',
      'bob',
    ])
    expect(existsSync(userDir)).toBe(false)
    expect(existsSync(join(dir, 'data', 'repos', own.id))).toBe(false)
    expect((await as(carol).get('/api/projects')).statusCode).toBe(401)
    // Logging in again starts afresh.
    const again = await loginAs(app, 'carol')
    expect((await as(again).get('/api/projects')).json()).toEqual([])
    expect((await as(again).get('/api/skills')).json()).toEqual([])
  })
})

describe('agents per user', () => {
  it('holds a user’s runs beyond their limit, within the instance’s', async () => {
    expect((await as(alice).send('PATCH', '/api/settings', { maxRunsPerUser: 1 })).statusCode).toBe(
      200,
    )
    const { id } = await project(bob, 'carnet')
    for (const title of ['Un', 'Deux']) {
      await as(bob).send('POST', `/api/projects/${id}/tickets`, { title })
    }
    const start = async (ticket: number) =>
      (
        await as(bob).send('POST', `/api/projects/${id}/tickets/${ticket}/runs`, {
          role: 'spec',
          mode: 'async',
        })
      ).json<AgentRun>()
    const first = await start(1)
    const second = await start(2)
    const status = async (run: AgentRun) =>
      (await as(bob).get(`/api/runs/${run.id}`)).json<AgentRun>().status
    await until(
      () => status(first),
      (s) => s === 'running',
    )
    expect(await status(second)).toBe('queued')

    // No limit of their own: the queue moves on.
    await as(alice).send('PATCH', '/api/settings', { maxRunsPerUser: 0 })
    await until(
      () => status(second),
      (s) => s === 'running',
    )

    for (const run of [first, second]) await as(bob).send('POST', `/api/runs/${run.id}/cancel`)
    await until(
      () => status(second),
      (s) => s === 'cancelled',
    )
    await new Promise((r) => setTimeout(r, 300))
  })
})
