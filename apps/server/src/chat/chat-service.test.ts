import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type {
  ChatEvent,
  Conversation,
  ConversationMatch,
  Ticket,
  UsageStats,
} from '@kanbrigade/shared'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { config } from '../config.js'
import type { ChatAgentContext, ChatAgentSession, ChatRunner } from './chat-runner.js'

let baseUrl = ''

/** Calls a tool of the conversation's MCP server, as a harness would. */
async function callTool(ctx: ChatAgentContext, name: string, args: Record<string, unknown>) {
  const client = new Client({ name: 'fake', version: '0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(new URL(ctx.mcpUrl).pathname, baseUrl)),
  )
  try {
    const result = await client.callTool({ name, arguments: args })
    const [first] = result.content as { text: string }[]
    return { error: Boolean(result.isError), text: first?.text ?? '' }
  } finally {
    await client.close()
  }
}

/** Fake chat agent: acts on keywords of the message, through the real MCP server. */
class FakeChatRunner implements ChatRunner {
  opened: ChatAgentContext[] = []
  prompts: string[] = []
  closed = 0

  isReady() {
    return true
  }

  async open(ctx: ChatAgentContext): Promise<ChatAgentSession> {
    this.opened.push(ctx)
    ctx.setSessionId(`session-${this.opened.length}`)
    return {
      prompt: async (text, signal) => {
        this.prompts.push(text)
        if (text.includes('CREATE')) {
          const result = await callTool(ctx, 'create_ticket', {
            title: 'Partage par lien',
            body: '## Contexte\nPartager une liste.',
          })
          ctx.emit('text', result.text)
        } else if (text.includes('EDIT')) {
          const result = await callTool(ctx, 'update_ticket', {
            id: 1,
            body: '## Contexte\nPartager une liste, en lecture seule.',
            status: 'ready',
          })
          ctx.emit('text', result.text)
        } else if (text.includes('MOVE')) {
          const ticketId = Number(/#(\d+)/.exec(text)?.[1])
          const result = await callTool(ctx, 'update_ticket', { id: ticketId, status: 'backlog' })
          ctx.emit(result.error ? 'error' : 'text', result.text)
        } else if (text.includes('CROSS')) {
          const projects = await callTool(ctx, 'list_projects', {})
          const created = await callTool(ctx, 'create_ticket', {
            title: 'Exposer l’API de partage',
            project: 'atelier',
          })
          const unknown = await callTool(ctx, 'list_tickets', { project: 'inconnu' })
          ctx.emit('text', [projects.text, created.text, unknown.text].join('\n'))
        } else if (text.includes('FOREIGN')) {
          const results = await Promise.all([
            callTool(ctx, 'list_projects', {}),
            callTool(ctx, 'list_tickets', { project: 'voisin' }),
            callTool(ctx, 'project_code', { project: 'voisin' }),
          ])
          ctx.emit('text', results.map((r) => r.text).join('\n'))
        } else if (text.includes('ASK')) {
          const answer = await ctx.ask({
            question: 'Le lien doit-il expirer ?',
            options: [{ label: '7 jours' }, { label: '30 jours' }],
            multiSelect: false,
          })
          ctx.emit('text', `Réponse : ${answer}`)
        } else if (text.includes('USAGE')) {
          ctx.addUsage?.({ input: 120, output: 30, cacheRead: 500 })
          ctx.setCost(0.25)
          ctx.emit('text', 'Fait.')
        } else if (text.includes('SLOW')) {
          await new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
          )
        } else {
          ctx.emit('text', 'Bonjour.')
        }
      },
      close: () => this.closed++,
    }
  }
}

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-chat-'))
const runner = new FakeChatRunner()
let app: App

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await read()
    if (ok(value)) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('délai dépassé')
}

const get = async <T>(url: string) => (await app.inject({ method: 'GET', url })).json<T>()
const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload })

/** Sends a message and waits for the agent to be done with it. */
async function say(id: string, text: string, ticketIds: number[] = [], projectIds: string[] = []) {
  const response = await post(`/api/conversations/${id}/messages`, {
    text,
    ticketIds,
    projectIds,
  })
  expect(response.statusCode).toBe(202)
  return until(
    () => get<Conversation>(`/api/conversations/${id}`),
    (c) => c.status === 'idle',
  )
}

const thread = (id: string) => get<ChatEvent[]>(`/api/conversations/${id}/events`)

beforeAll(async () => {
  const repo = join(dir, 'repo')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')

  const dataDir = join(dir, 'data')
  app = await buildApp(
    {
      ...config,
      logLevel: 'silent',
      dataDir,
      dbFile: join(dataDir, 'kanbrigade.db'),
      projectsDir: join(dataDir, 'projects'),
      reposDir: join(dataDir, 'repos'),
      worktreesDir: join(dataDir, 'worktrees'),
      harnessesDir: join(dataDir, 'harnesses'),
      toolsDir: join(dataDir, 'tools'),
      skillsDir: join(dataDir, 'skills'),
      migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
      webDistDir: undefined,
    },
    { runners: [], chatRunner: runner },
  )
  baseUrl = await app.listen({ port: 0, host: '127.0.0.1' })
  await app.inject({ method: 'PATCH', url: '/api/settings', payload: { language: 'fr' } })

  await post('/api/projects', {
    repoUrl: repo,
    name: 'carnet',
    defaultAgents: { spec: 'claude', dev: 'claude', review: 'claude' },
    models: { spec: 'opus', dev: '', review: '' },
    autoRun: false,
  })
  await until(
    () => get<{ status: string }>('/api/projects/carnet'),
    (p) => p.status === 'ready',
  )
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('agent de discussion', () => {
  let id = ''

  it('crée une discussion avec l’agent et le modèle de la spec du projet', async () => {
    const response = await post('/api/projects/carnet/conversations', {})
    expect(response.statusCode).toBe(201)
    const conversation = response.json<Conversation>()
    expect(conversation).toMatchObject({
      projectId: 'carnet',
      agent: 'claude',
      model: 'opus',
      status: 'idle',
      title: 'Nouvelle discussion',
    })
    id = conversation.id
  })

  it('crée un ticket en Backlog, dans le clone du dépôt, avec le prompt système au premier tour', async () => {
    const conversation = await say(id, 'CREATE un ticket pour partager une liste')
    expect(conversation.title).toBe('CREATE un ticket pour partager une liste')
    expect(conversation).toMatchObject({ ticketCount: 1, pinned: false })

    const ctx = runner.opened[0]!
    // Its own checkout of the remote's main branch, not the clone.
    expect(ctx.cwd).toBe(join(dir, 'data', 'worktrees', 'carnet', '.chat'))
    expect((await thread(id))[1]).toMatchObject({
      kind: 'status',
      text: expect.stringMatching(/^Code lu : origin\/main \(\w{7}\)$/),
    })
    expect(ctx.model).toBe('opus')
    expect(runner.prompts[0]).toContain("Tu es l'agent de discussion de Kanbrigade")
    expect(runner.prompts[0]).toContain('---\n\nCREATE un ticket')

    const ticket = await get<Ticket>('/api/projects/carnet/tickets/1')
    expect(ticket).toMatchObject({ title: 'Partage par lien', status: 'backlog' })
    const events = await thread(id)
    expect(events.map((e) => e.kind)).toEqual(['user', 'status', 'ticket', 'text'])
    expect(events[2]!.ticket).toMatchObject({ type: 'created', ticketId: 1, undone: false })
    expect(events[3]!.text).toBe('Ticket #1 créé en Backlog.')
  })

  it('garde le processus de l’agent d’un message à l’autre et joint les tickets cités', async () => {
    await say(id, 'EDIT le ticket', [1])
    expect(runner.opened).toHaveLength(1)
    expect(runner.prompts[1]).not.toContain('agent de discussion')
    expect(runner.prompts[1]).toContain(
      'Tickets joints à ce message (lis-les avec get_ticket) : #1 « Partage par lien »',
    )

    const ticket = await get<Ticket>('/api/projects/carnet/tickets/1')
    expect(ticket).toMatchObject({
      status: 'ready',
      body: expect.stringContaining('lecture seule'),
    })
    const action = (await thread(id)).at(-2)!.ticket
    expect(action).toMatchObject({
      type: 'updated',
      before: { status: 'backlog', body: '## Contexte\nPartager une liste.' },
      after: { status: 'ready' },
    })
    // The same ticket, counted once.
    expect((await get<Conversation>(`/api/conversations/${id}`)).ticketCount).toBe(1)
  })

  it('met la copie du code à jour avant chaque tour et le dit à l’agent', async () => {
    const ctx = runner.opened[0]!
    expect(existsSync(join(ctx.cwd, 'game.js'))).toBe(false)
    const repo = join(dir, 'repo')
    writeFileSync(join(repo, 'game.js'), 'export {}\n')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    git('add', 'game.js')
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'game')

    await say(id, 'Où en est le jeu ?')
    expect(existsSync(join(ctx.cwd, 'game.js'))).toBe(true)
    expect(runner.prompts.at(-1)).toContain('Le code a changé depuis ton dernier message')
    // The clone's own checkout (and its tickets, with the repo store) is left alone.
    expect(existsSync(join(dir, 'data', 'repos', 'carnet', 'game.js'))).toBe(false)
    // Not counted as a ticket worktree.
    expect((await get<{ worktreeCount: number }>('/api/projects/carnet')).worktreeCount).toBe(0)

    await say(id, 'Et maintenant ?')
    expect(runner.prompts.at(-1)).not.toContain('Le code a changé')
  })

  it('annule les modifications dans l’ordre inverse, puis le dit à l’agent', async () => {
    const events = await thread(id)
    const created = events.find((e) => e.ticket?.type === 'created')!
    const updated = events.find((e) => e.ticket?.type === 'updated')!

    // The creation is undone only once the later change is.
    expect((await post(`/api/conversations/${id}/events/${created.id}/undo`)).statusCode).toBe(409)
    const undone = await post(`/api/conversations/${id}/events/${updated.id}/undo`)
    expect(undone.json<ChatEvent>().ticket?.undone).toBe(true)
    expect(await get<Ticket>('/api/projects/carnet/tickets/1')).toMatchObject({
      status: 'backlog',
      body: '## Contexte\nPartager une liste.',
    })
    expect((await post(`/api/conversations/${id}/events/${updated.id}/undo`)).statusCode).toBe(409)

    expect((await post(`/api/conversations/${id}/events/${created.id}/undo`)).statusCode).toBe(200)
    expect(
      (await app.inject({ method: 'GET', url: '/api/projects/carnet/tickets/1' })).statusCode,
    ).toBe(404)
    expect((await get<Conversation>(`/api/conversations/${id}`)).ticketCount).toBe(0)

    await say(id, 'Merci')
    expect(runner.prompts.at(-1)).toContain("Depuis ton dernier message, l'utilisateur a annulé :")
    expect(runner.prompts.at(-1)).toContain('la création du ticket #1 « Partage par lien »')
  })

  it('ne déplace pas un ticket hors de Backlog et Prêt', async () => {
    const created = await post('/api/projects/carnet/tickets', {
      title: 'Minuteurs',
      status: 'dev',
    })
    const ticketId = created.json<Ticket>().id
    await say(id, `MOVE le ticket #${ticketId}`)
    const last = (await thread(id)).at(-1)!
    expect(last).toMatchObject({ kind: 'error' })
    expect(last.text).toContain('seul l’utilisateur peut le déplacer')
    expect((await get<Ticket>(`/api/projects/carnet/tickets/${ticketId}`)).status).toBe('dev')
  })

  it('pose une question dans le fil et attend la réponse', async () => {
    await post(`/api/conversations/${id}/messages`, { text: 'ASK' })
    await until(
      () => get<Conversation>(`/api/conversations/${id}`),
      (c) => c.status === 'waiting_input',
    )
    expect((await post(`/api/conversations/${id}/messages`, { text: 'Autre' })).statusCode).toBe(
      409,
    )
    const question = (await thread(id)).at(-1)!
    expect(question).toMatchObject({ kind: 'question', text: 'Le lien doit-il expirer ?' })

    const answered = await post(`/api/conversations/${id}/events/${question.id}/answer`, {
      answer: '30 jours',
    })
    expect(answered.json<ChatEvent>().question?.answer).toBe('30 jours')
    await until(
      () => get<Conversation>(`/api/conversations/${id}`),
      (c) => c.status === 'idle',
    )
    expect((await thread(id)).at(-1)!.text).toBe('Réponse : 30 jours')
  })

  it('arrête la réponse en cours sans fermer l’agent', async () => {
    await post(`/api/conversations/${id}/messages`, { text: 'SLOW' })
    expect((await post(`/api/conversations/${id}/cancel`)).statusCode).toBe(200)
    await until(
      () => get<Conversation>(`/api/conversations/${id}`),
      (c) => c.status === 'idle',
    )
    expect((await thread(id)).at(-1)).toMatchObject({ kind: 'status', text: 'Réponse arrêtée' })
    expect(runner.closed).toBe(0)
  })

  it('change de modèle : l’agent repart sur sa session avec le nouveau modèle', async () => {
    const patch = (model: string) =>
      app.inject({ method: 'PATCH', url: `/api/conversations/${id}`, payload: { model } })
    expect((await patch('bad model!')).statusCode).toBe(400)
    const response = await patch('sonnet')
    expect(response.json<Conversation>().model).toBe('sonnet')
    expect(runner.closed).toBe(1)
    expect((await thread(id)).at(-1)).toMatchObject({ kind: 'status', text: 'Modèle : sonnet' })

    await say(id, 'Bonjour')
    expect(runner.opened).toHaveLength(2)
    expect(runner.opened[1]).toMatchObject({ model: 'sonnet', resumeSessionId: 'session-1' })
    // A resumed session already has the system prompt.
    expect(runner.prompts.at(-1)).not.toContain('agent de discussion')
  })

  it('crée une discussion avec le modèle choisi', async () => {
    const response = await post('/api/projects/carnet/conversations', { model: 'haiku' })
    const conversation = response.json<Conversation>()
    expect(conversation.model).toBe('haiku')
    await app.inject({ method: 'DELETE', url: `/api/conversations/${conversation.id}` })
  })

  it('lit et écrit dans un autre projet cité avec @', async () => {
    const other = join(dir, 'atelier')
    execFileSync('git', ['init', '-q', '-b', 'main', other])
    writeFileSync(join(other, 'api.js'), 'export {}\n')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: other })
    git('add', 'api.js')
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'api')
    await post('/api/projects', { repoUrl: other, name: 'atelier', autoRun: false })
    await until(
      () => get<{ status: string }>('/api/projects/atelier'),
      (p) => p.status === 'ready',
    )

    const otherCode = join(dir, 'data', 'worktrees', 'atelier', '.chat')
    const conversation = await say(id, 'CROSS voir @atelier', [], ['atelier', 'inconnu', 'carnet'])
    expect(conversation.linkedProjectIds).toEqual(['atelier'])
    expect(runner.prompts.at(-1)).toContain('Projets cités dans ce message')
    expect(runner.prompts.at(-1)).toContain(`atelier (project: "atelier") : code dans ${otherCode}`)
    expect(existsSync(join(otherCode, 'api.js'))).toBe(true)

    const events = await thread(id)
    const texts = events.map((e) => e.text)
    expect(texts).toContain('Projet cité : atelier. L’agent lit aussi son code et ses tickets.')
    expect(texts.some((t) => /^Code lu \(atelier\) : origin\/main/.test(t))).toBe(true)
    const reply = events.at(-1)!.text
    expect(reply).toContain('- atelier (project: "atelier")')
    expect(reply).toContain('Ticket #1 créé en Backlog dans atelier.')
    expect(reply).toContain('Projet « inconnu » introuvable : list_projects donne les identifiants')

    const created = events.find((e) => e.ticket?.projectId === 'atelier')!
    expect(created.ticket).toMatchObject({ type: 'created', ticketId: 1 })
    expect((await get<Ticket>('/api/projects/atelier/tickets/1')).status).toBe('backlog')
    await post(`/api/conversations/${id}/events/${created.id}/undo`)
    expect(
      (await app.inject({ method: 'GET', url: '/api/projects/atelier/tickets/1' })).statusCode,
    ).toBe(404)

    // Cited once: the next messages no longer repeat it, but its copy stays readable.
    await app.inject({
      method: 'PATCH',
      url: `/api/conversations/${id}`,
      payload: { model: 'opus' },
    })
    await say(id, 'Et ensuite ?')
    expect(runner.prompts.at(-1)).not.toContain('Projets cités')
    expect(runner.prompts.at(-1)).toContain('du projet atelier (supprimé)')
    expect(runner.opened.at(-1)!.additionalDirectories).toEqual([otherCode])
  })

  it('never reaches the projects of another user', async () => {
    // Another user's project, as the multi-user mode stores it.
    const db = new Database(join(dir, 'data', 'kanbrigade.db'))
    db.prepare(
      `INSERT INTO projects (id, user_id, name, repo_url, forge, default_agents, status)
       VALUES ('voisin', 'someone-else', 'voisin', '/nowhere', 'other', '{}', 'ready')`,
    ).run()
    db.close()

    const conversation = await say(id, 'FOREIGN voir @voisin', [], ['voisin'])
    expect(conversation.linkedProjectIds).not.toContain('voisin')
    const reply = (await thread(id)).at(-1)!.text
    expect(reply).not.toContain('project: "voisin"')
    expect(reply.match(/Projet « voisin » introuvable/g)).toHaveLength(2)
    expect((await app.inject({ method: 'GET', url: '/api/projects/voisin' })).statusCode).toBe(404)
    expect((await get<{ id: string }[]>('/api/projects')).map((p) => p.id)).not.toContain('voisin')
  })

  it('renames and pins the conversation without moving it in the history', async () => {
    const before = await get<Conversation>(`/api/conversations/${id}`)
    const closed = runner.closed
    const patch = (payload: object) =>
      app.inject({ method: 'PATCH', url: `/api/conversations/${id}`, payload })
    expect((await patch({ title: '  ' })).statusCode).toBe(400)
    const response = await patch({ title: ' Partage de listes ', pinned: true })
    expect(response.json<Conversation>()).toMatchObject({
      title: 'Partage de listes',
      pinned: true,
      model: before.model,
      updatedAt: before.updatedAt,
    })
    // Renaming does not touch the agent's session.
    expect(runner.closed).toBe(closed)
    expect((await thread(id)).at(-1)!.text).not.toMatch(/^Modèle/)
  })

  it('finds the conversations whose messages contain a text', async () => {
    const search = async (q: string) =>
      app.inject({
        method: 'GET',
        url: `/api/projects/carnet/conversations/search?q=${encodeURIComponent(q)}`,
      })
    const found = await search('POUR PARTAGER')
    expect(found.json<ConversationMatch[]>()).toEqual([
      {
        conversationId: id,
        eventId: expect.any(Number),
        snippet: 'CREATE un ticket pour partager une liste',
      },
    ])
    // `%` and `_` are searched as such.
    expect((await search('a%')).json()).toEqual([])
    expect((await search('a')).statusCode).toBe(400)
  })

  it('supprime la discussion et arrête son agent', async () => {
    expect(await get<Conversation[]>('/api/projects/carnet/conversations')).toHaveLength(1)
    const response = await app.inject({ method: 'DELETE', url: `/api/conversations/${id}` })
    expect(response.statusCode).toBe(204)
    expect(runner.closed).toBe(3)
    expect((await app.inject({ method: 'GET', url: `/api/conversations/${id}` })).statusCode).toBe(
      404,
    )
  })
})

describe('MCP servers of the chat agent', () => {
  it('gives the chat agent the servers the project enables for the chat role', async () => {
    const server = (name: string) => ({
      name,
      description: '',
      transport: 'stdio',
      url: '',
      headers: [],
      command: 'uvx',
      args: [name],
      env: [],
      trustedReadOnly: true,
    })
    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { mcpServers: [server('docs'), server('sentry')] },
    })
    await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet',
      payload: { mcpServers: { docs: ['chat'], sentry: ['dev'] } },
    })
    const conversation = (await post('/api/projects/carnet/conversations', {})).json<Conversation>()
    await say(conversation.id, 'Bonjour')
    expect(runner.opened.at(-1)!.mcpServers.map((s) => s.name)).toEqual(['docs'])
  })
})

describe('skills of the chat agent', () => {
  it('installs the chat skills in the checkout, out of git, again after every sync', async () => {
    for (const name of ['triage', 'tdd']) {
      await post('/api/skills', {
        content: `---\nname: ${name}\ndescription: Skill ${name}\n---\n\nSteps.\n`,
      })
    }
    await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet',
      payload: { skills: { triage: ['chat'], tdd: ['dev'] } },
    })
    const conversation = (await post('/api/projects/carnet/conversations', {})).json<Conversation>()
    await say(conversation.id, 'Bonjour')
    const cwd = runner.opened.at(-1)!.cwd
    const status = () =>
      execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd }).toString()
    expect(existsSync(join(cwd, '.claude/skills/triage/SKILL.md'))).toBe(true)
    expect(existsSync(join(cwd, '.claude/skills/tdd'))).toBe(false)
    expect(status()).toBe('')
    expect((await thread(conversation.id)).map((e) => e.text)).toContain(
      'Skills installés : .claude/skills/triage',
    )

    // A new commit: the checkout moves, the skill stays.
    const repo = join(dir, 'repo')
    writeFileSync(join(repo, 'notes.md'), '# Notes\n')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    git('add', 'notes.md')
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'notes')
    await say(conversation.id, 'Et maintenant ?')
    expect(existsSync(join(cwd, 'notes.md'))).toBe(true)
    expect(existsSync(join(cwd, '.claude/skills/triage/SKILL.md'))).toBe(true)
    expect(status()).toBe('')
    // Reported once, not at every turn.
    const reports = (await thread(conversation.id)).filter((e) =>
      e.text.startsWith('Skills installés'),
    )
    expect(reports).toHaveLength(1)
  })
})

describe('consommation du chat', () => {
  it('enregistre les tokens de chaque tour dans la consommation', async () => {
    const { id: usageId } = (
      await post('/api/projects/carnet/conversations', {})
    ).json<Conversation>()
    await say(usageId, 'USAGE')
    await say(usageId, 'USAGE')
    const stats = await get<UsageStats>('/api/usage?projectId=carnet')
    expect(stats.bySource.find((s) => s.source === 'chat')?.tokens).toEqual({
      input: 240,
      output: 60,
      cacheRead: 1000,
    })
    expect(stats.byProfile).toContainEqual(
      expect.objectContaining({ source: 'chat', profile: 'chat' }),
    )
    expect(stats.totals.costUsd).toBeGreaterThan(0)
    // The turns are rows of their own, and go with the conversation.
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/conversations/${usageId}` })).statusCode,
    ).toBe(204)
    expect((await get<UsageStats>('/api/usage?projectId=carnet')).totals.tokens.input).toBe(0)
  })
})
