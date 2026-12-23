import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AgentQuestion,
  AgentRun,
  AuthSession,
  Conversation,
  DEFAULT_USER_ID,
  ProjectAutomations,
  ProjectSummary,
  PublicSettings,
  Skill,
  ServerEvent,
  UsageStats,
} from '@kanbrigade/shared'
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentRunContext, AgentRunner } from '../agents/agent-runner.js'
import { buildApp, type App } from '../app.js'
import type { ChatRunner } from '../chat/chat-runner.js'
import { registerOwnershipGuard } from './ownership.js'
import { fakeSso, loginAs, OIDC, testConfig } from './testing.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-ownership-'))
const repo = join(dir, 'repo')
let app: App
let alice = ''
let bob = ''

/** Contexts the agent was started with. */
const started: AgentRunContext[] = []

/** Agent that asks a question and waits for the answer: its run stays open during the tests. */
const asking: AgentRunner = {
  kind: 'claude',
  isReady: () => true,
  run: async (ctx) => {
    started.push(ctx)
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

  it('lists the automations of the user’s own projects only', async () => {
    const seen = async (cookie: string) =>
      (await as(cookie).get('/api/automations')).json<ProjectAutomations[]>()
    expect((await seen(alice)).map((p) => p.projectId)).toEqual(['carnet'])
    expect(await seen(bob)).toEqual([])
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

describe('settings and skills of each user', () => {
  const settingsOf = async (cookie: string) =>
    (await as(cookie).get('/api/settings')).json<PublicSettings>()

  it('keeps each user’s settings, over the instance’s shared ones', async () => {
    const audit = { ...(await settingsOf(bob)).agentProfiles[2]!, id: 'audit', name: 'Audit' }
    const saved = await as(bob).send('PATCH', '/api/settings', {
      language: 'en',
      agentProfiles: [audit],
    })
    expect(saved.statusCode).toBe(200)
    expect((await as(alice).send('PATCH', '/api/settings', { language: 'fr' })).statusCode).toBe(
      200,
    )
    expect(await settingsOf(bob)).toMatchObject({ language: 'en' })
    expect((await settingsOf(bob)).agentProfiles.map((p) => p.id)).toContain('audit')
    expect(await settingsOf(alice)).toMatchObject({ language: 'fr' })
    expect((await settingsOf(alice)).agentProfiles.map((p) => p.id)).not.toContain('audit')

    // The instance's settings: the admins change them, everyone reads them.
    expect((await as(bob).send('PATCH', '/api/settings', { parallelism: 7 })).statusCode).toBe(403)
    expect((await as(alice).send('PATCH', '/api/settings', { parallelism: 7 })).statusCode).toBe(
      200,
    )
    expect(await settingsOf(bob)).toMatchObject({ parallelism: 7 })
    // The settings page sends everything back: accepted as long as the instance's are unchanged.
    const page = { ...(await settingsOf(bob)), language: 'fr' }
    expect((await as(bob).send('PATCH', '/api/settings', page)).statusCode).toBe(200)
    await as(bob).send('PATCH', '/api/settings', { language: 'en' })
  })

  it('starts a project’s agents with its owner’s settings', async () => {
    const run = (
      await as(alice).send('POST', '/api/projects/carnet/tickets/1/runs', {
        role: 'spec',
        mode: 'async',
      })
    ).json<AgentRun>()
    const [question] = await until(
      async () => (await as(alice).get('/api/questions')).json<AgentQuestion[]>(),
      (questions) => questions.length > 0,
    )
    expect(started.at(-1)).toMatchObject({ locale: 'fr' })
    await as(alice).send('POST', `/api/questions/${question!.id}/answer`, { answer: 'Yes' })
    await until(
      async () => (await as(alice).get(`/api/runs/${run.id}`)).json<AgentRun>(),
      (r) => r.status === 'succeeded',
    )
    await new Promise((r) => setTimeout(r, 300))
  })

  it('gives each user their own skill library', async () => {
    const skill = (description: string) => ({
      content: `---\nname: notes\ndescription: ${description}\n---\n\nTake notes.\n`,
    })
    const socket = await app.injectWS('/ws', { headers: { cookie: alice } })
    const received: ServerEvent[] = []
    socket.on('message', (data: Buffer) => received.push(JSON.parse(String(data))))

    expect((await as(bob).send('POST', '/api/skills', skill('Bob’s'))).statusCode).toBe(201)
    expect((await as(alice).get('/api/skills')).json<Skill[]>()).toEqual([])
    expect((await as(alice).send('POST', '/api/skills', skill('Alice’s'))).statusCode).toBe(201)
    const descriptions = async (cookie: string) =>
      (await as(cookie).get('/api/skills')).json<Skill[]>().map((s) => s.description)
    expect(await descriptions(alice)).toEqual(['Alice’s'])
    expect(await descriptions(bob)).toEqual(['Bob’s'])
    // The first admin keeps the library of the single-user mode; the others get their own folder.
    const bobId = (await as(bob).get('/api/auth/session')).json<AuthSession>().user!.id
    expect(existsSync(join(dir, 'data', 'skills', 'notes', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(dir, 'data', 'users', bobId, 'skills', 'notes', 'SKILL.md'))).toBe(true)

    await until(
      async () => received,
      (events) => events.some((e) => e.type === 'skill.updated'),
    )
    const skillEvents = received.filter((e) => e.type === 'skill.updated')
    expect(skillEvents.map((e) => e.skill.description)).toEqual(['Alice’s'])
    socket.terminate()
  })
})

describe('accounts of each user', () => {
  it('keeps each user’s forge tokens', async () => {
    const saved = await as(bob).send('PATCH', '/api/settings', { githubToken: 'ghp_bob' })
    expect(saved.statusCode).toBe(200)
    expect(saved.json<PublicSettings>().githubToken).toBe('••••••••')
    expect((await as(alice).get('/api/settings')).json<PublicSettings>().githubToken).toBe('')
  })

  it('runs the agents of a project in its owner’s HOME', async () => {
    const bobId = (await as(bob).get('/api/auth/session')).json<AuthSession>().user!.id
    const run = (
      await as(bob).send('POST', '/api/projects/carnet-2/tickets/1/runs', {
        role: 'spec',
        mode: 'async',
      })
    ).json<AgentRun>()
    const [question] = await until(
      async () => (await as(bob).get('/api/questions')).json<AgentQuestion[]>(),
      (questions) => questions.length > 0,
    )
    const ctx = started.find((c) => c.run.id === run.id)!
    expect(ctx.env.HOME).toBe(join(dir, 'data', 'users', bobId, 'home'))
    expect(ctx.env.XDG_CONFIG_HOME).toBe(join(dir, 'data', 'users', bobId, 'home', '.config'))
    // The first admin's agents keep the server's HOME, with the logins made before.
    expect(started.find((c) => c.run.projectId === 'carnet')!.env.HOME).toBeUndefined()

    await as(bob).send('POST', `/api/questions/${question!.id}/answer`, { answer: 'Yes' })
    await until(
      async () => (await as(bob).get(`/api/runs/${run.id}`)).json<AgentRun>(),
      (r) => r.status === 'succeeded',
    )
    await new Promise((r) => setTimeout(r, 300))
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
