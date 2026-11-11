import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AgentQuestion,
  AgentRun,
  AuthSession,
  Conversation,
  DEFAULT_USER_ID,
  ProjectSummary,
  ServerEvent,
  UsageStats,
} from '@kanbrigade/shared'
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentRunner } from '../agents/agent-runner.js'
import { buildApp, type App } from '../app.js'
import type { ChatRunner } from '../chat/chat-runner.js'
import { registerOwnershipGuard } from './ownership.js'
import { fakeSso, loginAs, OIDC, testConfig } from './testing.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-ownership-'))
const repo = join(dir, 'repo')
let app: App
let alice = ''
let bob = ''

/** Agent that asks a question and waits for the answer: its run stays open during the tests. */
const asking: AgentRunner = {
  kind: 'claude',
  isReady: () => true,
  run: async (ctx) => {
    const answer = await ctx.ask({
      question: 'Go?',
      options: [{ label: 'Yes' }],
      multiSelect: false,
    })
    return { summary: answer }
  },
}
const quietChat: ChatRunner = {
  isReady: () => true,
  open: async () => ({ prompt: async () => undefined, close: () => undefined }),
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

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'],
    { cwd: repo },
  )
  const dataDir = join(dir, 'data')

  // A project from before the multi-user mode.
  const single = await buildApp(testConfig(dataDir, { multiUser: false }), { runners: [] })
  await single.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { repoUrl: repo, name: 'carnet' },
  })
  await until(
    async () => (await single.inject({ url: '/api/projects/carnet' })).json<ProjectSummary>(),
    (p) => p.status === 'ready',
  )
  // The end of the clone is published right after: let it land before closing the database.
  await new Promise((r) => setTimeout(r, 200))
  await single.close()

  app = await buildApp(testConfig(dataDir, { multiUser: true, oidc: OIDC }), {
    runners: [asking],
    chatRunner: quietChat,
    oidc: fakeSso,
  })
  await app.ready()
  alice = await loginAs(app, 'alice')
  bob = await loginAs(app, 'bob')
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('projects of each user', () => {
  it('hands the single-user projects to the first admin', async () => {
    const me = (await as(alice).get('/api/auth/session')).json<AuthSession>()
    expect(me.user?.id).toBe(DEFAULT_USER_ID)
    const ids = async (cookie: string) =>
      (await as(cookie).get('/api/projects')).json<ProjectSummary[]>().map((p) => p.id)
    expect(await ids(alice)).toEqual(['carnet'])
    expect(await ids(bob)).toEqual([])
  })

  it('answers 404 on another user’s project, as on a missing one', async () => {
    const missing = await as(bob).get('/api/projects/nope')
    expect(missing.statusCode).toBe(404)
    const requests = [
      as(bob).get('/api/projects/carnet'),
      as(bob).get('/api/projects/carnet/tickets'),
      as(bob).send('POST', '/api/projects/carnet/tickets', { title: 'Intrus' }),
      as(bob).send('PATCH', '/api/projects/carnet', { name: 'pris' }),
      as(bob).send('DELETE', '/api/projects/carnet'),
      as(bob).get('/api/projects/carnet/conversations'),
      as(bob).get('/api/runs?projectId=carnet'),
      as(bob).get('/api/usage?projectId=carnet'),
    ]
    for (const response of await Promise.all(requests)) {
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual(missing.json())
    }
    await expect(
      app.injectWS('/ws/previews/carnet/1', { headers: { cookie: bob } }),
    ).rejects.toThrow(/404/)
    expect((await as(alice).get('/api/projects/carnet/tickets')).statusCode).toBe(200)
  })

  it('gives each user their own project id for the same name', async () => {
    const created = await as(bob).send('POST', '/api/projects', { repoUrl: repo, name: 'carnet' })
    expect(created.statusCode).toBe(202)
    expect(created.json()).toMatchObject({ id: 'carnet-2', name: 'carnet' })
    const again = await as(alice).send('POST', '/api/projects', { repoUrl: repo, name: 'carnet' })
    expect(again.statusCode).toBe(409)
    await until(
      async () => (await as(bob).get('/api/projects/carnet-2')).json<ProjectSummary>(),
      (p) => p.status === 'ready',
    )
  })

  it('only sends each user the events of their projects', async () => {
    const listen = async (cookie: string) => {
      const received: ServerEvent[] = []
      const socket = await app.injectWS('/ws', { headers: { cookie } })
      socket.on('message', (data: Buffer) => received.push(JSON.parse(String(data))))
      return { socket, received }
    }
    const [a, b] = await Promise.all([listen(alice), listen(bob)])
    await as(alice).send('POST', '/api/projects/carnet/tickets', { title: 'Côté Alice' })
    await as(bob).send('POST', '/api/projects/carnet-2/tickets', { title: 'Côté Bob' })
    const created = (events: ServerEvent[]) =>
      events.filter((e) => e.type === 'ticket.created').map((e) => e.projectId)
    await until(
      async () => created(a.received),
      (ids) => ids.length > 0,
    )
    await until(
      async () => created(b.received),
      (ids) => ids.length > 0,
    )
    const projects = (events: ServerEvent[]) =>
      new Set(events.map((e) => ('projectId' in e ? e.projectId : undefined)).filter(Boolean))
    expect(projects(a.received)).toEqual(new Set(['carnet']))
    expect(projects(b.received)).toEqual(new Set(['carnet-2']))
    a.socket.terminate()
    b.socket.terminate()
  })

  it('keeps the runs, questions and conversations of a project to its owner', async () => {
    const started = await as(alice).send('POST', '/api/projects/carnet/tickets/1/runs', {
      role: 'spec',
      mode: 'async',
    })
    expect(started.statusCode).toBe(201)
    const run = started.json<AgentRun>()
    const [question] = await until(
      async () => (await as(alice).get('/api/questions')).json<AgentQuestion[]>(),
      (questions) => questions.length > 0,
    )
    const conversation = (
      await as(alice).send('POST', '/api/projects/carnet/conversations', {})
    ).json<Conversation>()

    for (const response of await Promise.all([
      as(bob).get(`/api/runs/${run.id}`),
      as(bob).get(`/api/runs/${run.id}/events`),
      as(bob).send('POST', `/api/runs/${run.id}/cancel`),
      as(bob).send('POST', `/api/questions/${question!.id}/answer`, { answer: 'Yes' }),
      as(bob).get(`/api/conversations/${conversation.id}`),
      as(bob).send('DELETE', `/api/conversations/${conversation.id}`),
    ])) {
      expect(response.statusCode).toBe(404)
    }
    await expect(
      app.injectWS(`/ws/terminal/${run.id}`, { headers: { cookie: bob } }),
    ).rejects.toThrow(/404/)
    expect((await as(bob).get('/api/runs')).json()).toEqual([])
    expect((await as(bob).get('/api/questions')).json()).toEqual([])
    expect((await as(alice).get('/api/runs')).json<AgentRun[]>().map((r) => r.id)).toEqual([run.id])
    const usage = (await as(bob).get('/api/usage')).json<UsageStats>()
    expect(usage.byProject.map((p) => p.projectId)).not.toContain('carnet')

    const answered = await as(alice).send('POST', `/api/questions/${question!.id}/answer`, {
      answer: 'Yes',
    })
    expect(answered.statusCode).toBe(200)
    await until(
      async () => (await as(alice).get(`/api/runs/${run.id}`)).json<AgentRun>(),
      (r) => r.status === 'succeeded',
    )
    // The end of the run (worktree, queue) is published right after.
    await new Promise((r) => setTimeout(r, 300))
  })

  it('keeps the system page for the admins', async () => {
    expect((await as(bob).get('/api/system')).statusCode).toBe(403)
    expect((await as(alice).get('/api/system')).statusCode).toBe(200)
  })
})

describe('ownership guard', () => {
  it('refuses a route whose parameters it cannot place', () => {
    const server = Fastify()
    registerOwnershipGuard(server, {
      ownerOf: () => undefined,
      projectOfRun: () => undefined,
      projectOfQuestion: () => undefined,
      projectOfConversation: () => undefined,
    })
    expect(() => server.get('/api/widgets/:id', () => 'ok')).toThrow(
      /\/api\/widgets\/:id: classify its parameters/,
    )
  })
})
