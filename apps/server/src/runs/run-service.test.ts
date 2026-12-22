import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_WORKFLOW,
  SECRET_MASK,
  templateWorkflow,
  type AgentProfile,
  type AgentQuestion,
  type AgentRun,
  type Project,
  type Ticket,
  type TransitionBody,
} from '@kanbrigade/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentRunContext, AgentRunner } from '../agents/agent-runner.js'
import { buildApp, type App } from '../app.js'
import { config } from '../config.js'

/**
 * Fake agent: asks a question, writes the answer into the ticket, then finishes. The dev
 * agent reports its tokens over two turns, the others report none.
 */
class FakeRunner implements AgentRunner {
  readonly kind = 'claude' as const
  contexts: AgentRunContext[] = []

  async run(ctx: AgentRunContext) {
    this.contexts.push(ctx)
    ctx.setSessionId('session-1')
    ctx.emit('text', 'Je lis le ticket.')
    ctx.setCost(0.12)
    if (ctx.run.role === 'dev') ctx.addUsage({ input: 1000, output: 200, cacheRead: 5000 })
    const answer = await ctx.ask({
      question: 'Le lien doit-il expirer ?',
      options: [{ label: '7 jours' }, { label: '30 jours' }],
      multiSelect: false,
    })
    ctx.emit('mcp', 'expiration', 'update_ticket')
    if (ctx.run.role === 'dev') ctx.addUsage({ input: 500, output: 100, thought: 30 })
    return { summary: `Réponse reçue : ${answer}` }
  }
}

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-test-'))
const runner = new FakeRunner()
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
    { runners: [runner] },
  )
  await app.ready()
  await app.inject({ method: 'PATCH', url: '/api/settings', payload: { language: 'fr' } })

  await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: {
      repoUrl: repo,
      name: 'carnet',
      defaultAgents: { spec: 'claude', dev: 'claude', review: 'claude' },
      models: { spec: '', dev: 'sonnet', review: '' },
      efforts: { dev: 'high' },
      git: { userName: '', userEmail: 'dev@carnet.fr', commitFormat: '', language: 'français' },
      agentPrompts: { spec: '', dev: 'Custom dev prompt of the project.', review: '' },
      autoRun: true,
    },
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

describe('cycle d’une exécution', () => {
  it('lance l’agent dev à l’entrée en Dev, relaie sa question, puis passe le ticket en Review', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Partage par lien' },
    })
    await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet/tickets/1',
      payload: { status: 'dev' },
    })

    const [question] = await until(
      () => get<AgentQuestion[]>('/api/questions'),
      (q) => q.length === 1,
    )
    expect(question).toMatchObject({
      ticketId: 1,
      role: 'dev',
      question: 'Le lien doit-il expirer ?',
    })
    // The cost is recorded before the end of the run.
    expect(await get<AgentRun>(`/api/runs/${question!.runId}`)).toMatchObject({
      status: 'waiting_input',
      costUsd: 0.12,
      tokens: { input: 1000, output: 200, cacheRead: 5000 },
    })

    // The ticket's worktree and branch exist.
    const ctx = runner.contexts[0]!
    expect(ctx.workdir).toContain('ticket-1-partage-par-lien')
    // Model set by the project for the Dev step.
    expect(ctx.model).toBe('sonnet')
    // Git settings of the project, completed by the application's ones.
    expect(ctx.git).toEqual({
      userName: '',
      userEmail: 'dev@carnet.fr',
      commitFormat: 'conventional',
      language: 'français',
    })
    expect(ctx.systemPrompt).toContain('pull request dans cette langue : français')
    // Role block set by the project, in place of the default one.
    expect(ctx.systemPrompt).toContain('Custom dev prompt of the project.')
    expect(ctx.systemPrompt).not.toContain("Tu es l'agent dev.")
    const ticket = await get<Ticket>('/api/projects/carnet/tickets/1')
    expect(ticket.branch).toBe('ticket/1-partage-par-lien')

    // The harness of a running agent cannot be removed.
    const uninstall = await app.inject({ method: 'DELETE', url: '/api/harnesses/claude' })
    expect(uninstall.statusCode).toBe(409)
    expect(uninstall.json()).toEqual({
      error: 'A running run uses this harness',
      code: 'harnessUsedByRun',
    })

    await app.inject({
      method: 'POST',
      url: `/api/questions/${question!.id}/answer`,
      payload: { answer: '30 jours', details: 'révocable' },
    })

    const run = await until(
      () => get<AgentRun>(`/api/runs/${question!.runId}`),
      (r) => r.status === 'succeeded',
    )
    expect(run.result).toBe('Réponse reçue : 30 jours\n\nPrécisions : révocable')
    expect(run.sessionId).toBe('session-1')
    expect(run.model).toBe('sonnet')
    // Tokens summed over the turns of the run.
    expect(run.tokens).toEqual({ input: 1500, output: 300, cacheRead: 5000, thought: 30 })
    // Its MCP token went with it.
    const expired = await app.inject({ method: 'POST', url: new URL(ctx.mcpUrl).pathname })
    expect(expired.statusCode).toBe(401)
    expect(expired.json()).toEqual({
      error: 'Run finished: expired MCP token',
      code: 'mcpTokenExpired',
    })

    const events = await get<{ kind: string }[]>(`/api/runs/${run.id}/events`)
    expect(events.map((e) => e.kind)).toEqual(['status', 'text', 'user', 'mcp'])

    // End of the dev agent: the ticket moves to Review, which starts the review agent.
    await until(
      () => get<Ticket>('/api/projects/carnet/tickets/1'),
      (t) => t.status === 'review',
    )
    const runs = await until(
      () => get<AgentRun[]>('/api/runs?projectId=carnet'),
      (r) => r.some((x) => x.role === 'review'),
    )
    expect(runs.find((r) => r.role === 'review')?.agent).toBe('claude')
    // No model for Review in the project: the application's one.
    await until(
      async () => runner.contexts.length,
      (n) => n === 2,
    )
    expect(runner.contexts[1]!.model).toBe('')
    expect(runs.find((r) => r.role === 'review')?.model).toBe('')
    // The review agent reports no usage: no tokens.
    expect(runs.find((r) => r.role === 'review')?.tokens).toBeUndefined()
  })

  it('refuse une deuxième exécution sur un ticket déjà occupé', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Minuteurs' },
    })
    const first = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets/2/runs',
      payload: { role: 'spec' },
    })
    expect(first.statusCode).toBe(201)
    const second = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets/2/runs',
      payload: { role: 'spec' },
    })
    expect(second.statusCode).toBe(409)
    await app.inject({ method: 'POST', url: `/api/runs/${first.json<AgentRun>().id}/cancel` })
  })

  it('refuse un harnais qui n’est pas installé', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Export CSV' },
    })
    for (const mode of ['async', 'sync']) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/projects/carnet/tickets/3/runs',
        payload: { role: 'spec', agent: 'codex', mode },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json()).toMatchObject({
        code: 'harnessNotInstalled',
        params: { harness: 'Codex' },
      })
    }
  })

  it('ne lance l’agent d’une colonne tout seul que si elle démarre seule', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Thème sombre' },
    })
    const id = created.json<Ticket>().id
    const reviewRuns = async () =>
      (await get<AgentRun[]>('/api/runs?projectId=carnet')).filter(
        (r) => r.ticketId === id && r.role === 'review',
      )
    const moveTo = (status: string) =>
      app.inject({
        method: 'PATCH',
        url: `/api/projects/carnet/tickets/${id}`,
        payload: { status },
      })
    const setReviewStart = (autoStart: boolean) =>
      app.inject({
        method: 'PATCH',
        url: '/api/projects/carnet',
        payload: {
          workflow: {
            ...DEFAULT_WORKFLOW,
            columns: DEFAULT_WORKFLOW.columns.map((c) =>
              c.id === 'review' ? { ...c, autoStart } : c,
            ),
          },
        },
      })

    expect((await setReviewStart(false)).statusCode).toBe(200)
    await moveTo('review')
    await new Promise((r) => setTimeout(r, 200))
    expect(await reviewRuns()).toEqual([])
    await moveTo('backlog')

    await setReviewStart(true)
    await moveTo('review')
    await until(reviewRuns, (r) => r.length === 1)
    await app.inject({ method: 'POST', url: `/api/runs/${(await reviewRuns())[0]!.id}/cancel` })
  })

  it('renvoie le ticket de Review à l’agent dev avec les remarques, en arrêtant la review', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Import OPML', status: 'review' },
    })
    const transition = (payload: TransitionBody | { to: string }) =>
      app.inject({ method: 'POST', url: '/api/projects/carnet/tickets/5/transition', payload })
    expect((await transition({ to: 'nowhere' })).statusCode).toBe(400)

    // The ticket created in Review launched its review, which waits for an answer.
    const [review] = await until(
      async () =>
        (await get<AgentRun[]>('/api/runs?projectId=carnet')).filter((r) => r.ticketId === 5),
      (r) => r.length === 1 && r[0]!.status === 'waiting_input',
    )

    // The language of the settings applies to the next runs.
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { language: 'en' } })
    const response = await transition({
      to: 'dev',
      run: { instructions: 'Gérer les flux sans titre' },
    })
    expect(response.statusCode).toBe(200)
    const result = response.json<{ ticket: Ticket; run: AgentRun }>()
    expect(result.ticket.status).toBe('dev')
    expect(result.run).toMatchObject({ role: 'dev', ticketId: 5 })
    expect((await get<AgentRun>(`/api/runs/${review!.id}`)).status).toBe('cancelled')

    const ctx = await until(
      async () => runner.contexts.find((c) => c.ticket?.id === 5 && c.run.role === 'dev'),
      Boolean,
    )
    // What the platform writes in the run's thread follows the language too.
    const events = await get<{ text: string }[]>(`/api/runs/${result.run.id}/events`)
    expect(events.map((e) => e.text)).toContainEqual(
      expect.stringMatching(/^Starting the dev agent in /),
    )
    // The run has read its language: switching back does not change it.
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { language: 'fr' } })
    expect(ctx!.locale).toBe('en')
    expect(ctx!.prompt).toContain('The ticket is back from review')
    expect(ctx!.prompt).toContain('Gérer les flux sans titre')
    expect(ctx!.systemPrompt).toContain('Reply and write in English.')
    // The language of the commits stays the one of the git settings.
    expect(ctx!.systemPrompt).toContain('the pull request in this language: français')
    // The automatic start of the Dev column did not start a second agent.
    const devRuns = (await get<AgentRun[]>('/api/runs?projectId=carnet')).filter(
      (r) => r.ticketId === 5 && r.role === 'dev',
    )
    expect(devRuns).toHaveLength(1)
    await app.inject({ method: 'POST', url: `/api/runs/${result.run.id}/cancel` })
    await until(
      () => get<AgentRun>(`/api/runs/${result.run.id}`),
      (r) => r.status === 'cancelled',
    )
  })

  it('déplace un ticket sans agent, relance l’agent de sa colonne, puis l’arrête en le sortant', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Recherche plein texte' },
    })
    const id = created.json<Ticket>().id
    const transition = async (payload: TransitionBody) => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/projects/carnet/tickets/${id}/transition`,
        payload,
      })
      expect(response.statusCode).toBe(200)
      return response.json<{ ticket: Ticket; run?: AgentRun }>()
    }
    const ticketRuns = async () =>
      (await get<AgentRun[]>('/api/runs?projectId=carnet')).filter((r) => r.ticketId === id)

    // `run: false` beats the auto-start of the column.
    const moved = await transition({ to: 'spec', run: false })
    expect(moved.ticket.status).toBe('spec')
    expect(moved.run).toBeUndefined()
    await new Promise((r) => setTimeout(r, 200))
    expect(await ticketRuns()).toEqual([])

    // The current column relaunches its agent.
    const relaunched = await transition({ to: 'spec', run: { mode: 'async' } })
    expect(relaunched.ticket.status).toBe('spec')
    expect(relaunched.run).toMatchObject({ role: 'spec' })
    await until(
      () => get<AgentRun>(`/api/runs/${relaunched.run!.id}`),
      (r) => r.status === 'waiting_input',
    )

    // Leaving the column stops its agent; a column without an agent launches none.
    const ready = await transition({ to: 'ready' })
    expect(ready.ticket.status).toBe('ready')
    expect(ready.run).toBeUndefined()
    expect((await get<AgentRun>(`/api/runs/${relaunched.run!.id}`)).status).toBe('cancelled')
    expect(await transition({ to: 'ready' })).toMatchObject({ ticket: { status: 'ready' } })
    expect(await ticketRuns()).toHaveLength(1)
  })

  it('enregistre le modèle choisi au lancement manuel, sinon résout le modèle habituel', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Mode hors ligne' },
    })
    const ticketId = created.json<Ticket>().id
    const start = (model?: string) =>
      app.inject({
        method: 'POST',
        url: `/api/projects/carnet/tickets/${ticketId}/runs`,
        payload: { role: 'dev', model },
      })
    const stop = async (run: AgentRun) => {
      await app.inject({ method: 'POST', url: `/api/runs/${run.id}/cancel` })
      await until(
        () => get<AgentRun>(`/api/runs/${run.id}`),
        (r) => r.status === 'cancelled',
      )
    }

    // Chosen model: stored on the run and passed to the agent (trimmed).
    const chosen = await start('  opus  ')
    expect(chosen.statusCode).toBe(201)
    expect(chosen.json<AgentRun>().model).toBe('opus')
    const ctx = await until(
      async () => runner.contexts.find((c) => c.run.id === chosen.json<AgentRun>().id),
      Boolean,
    )
    expect(ctx!.model).toBe('opus')
    await stop(chosen.json<AgentRun>())

    // A model name with unexpected characters is refused.
    expect((await start('opus; rm -rf /')).statusCode).toBe(400)

    // Without a choice (absent or empty): the model of the project's step.
    for (const model of [undefined, '  ']) {
      const run = await start(model)
      expect(run.json<AgentRun>().model).toBe('sonnet')
      await stop(run.json<AgentRun>())
    }
  })

  it('returns the stopped run as cancelled once its end is recorded', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Arrêt' },
    })
    const ticketId = created.json<Ticket>().id
    const run = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/carnet/tickets/${ticketId}/runs`,
        payload: { role: 'dev' },
      })
    ).json<AgentRun>()
    // The fake agent is running, waiting on its question.
    await until(
      () => get<AgentRun>(`/api/runs/${run.id}`),
      (r) => r.status === 'waiting_input',
    )

    const stopped = await app.inject({ method: 'POST', url: `/api/runs/${run.id}/cancel` })
    expect(stopped.statusCode).toBe(200)
    expect(stopped.json<AgentRun>()).toMatchObject({ status: 'cancelled' })
    expect(stopped.json<AgentRun>().finishedAt).toBeTruthy()
    expect((await get<AgentRun>(`/api/runs/${run.id}`)).status).toBe('cancelled')
  })

  it('enregistre l’effort choisi au lancement, sinon celui du projet', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Effort' },
    })
    const ticketId = created.json<Ticket>().id
    const start = (effort?: string) =>
      app.inject({
        method: 'POST',
        url: `/api/projects/carnet/tickets/${ticketId}/runs`,
        payload: { role: 'dev', effort },
      })
    const stop = async (run: AgentRun) => {
      await app.inject({ method: 'POST', url: `/api/runs/${run.id}/cancel` })
      await until(
        () => get<AgentRun>(`/api/runs/${run.id}`),
        (r) => r.status === 'cancelled',
      )
    }

    // Chosen effort: stored on the run and passed to the agent.
    const chosen = (await start('max')).json<AgentRun>()
    expect(chosen.effort).toBe('max')
    const ctx = await until(
      async () => runner.contexts.find((c) => c.run.id === chosen.id),
      Boolean,
    )
    expect(ctx!.effort).toBe('max')
    await stop(chosen)

    // An unknown level is refused; one Claude does not take falls back to the project's.
    expect((await start('extreme')).statusCode).toBe(400)
    for (const effort of [undefined, '', 'minimal']) {
      const run = (await start(effort)).json<AgentRun>()
      expect(run.effort).toBe('high')
      await stop(run)
    }
  })

  it('gives an external MCP server to the roles the project enables it for only', async () => {
    const jira = {
      name: 'jira',
      description: '',
      transport: 'http',
      url: 'https://jira.example/mcp',
      headers: [{ name: 'Authorization', value: 'Bearer secret' }],
      command: '',
      args: [],
      env: [],
      trustedReadOnly: false,
    }
    const saved = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { mcpServers: [jira] },
    })
    expect(saved.json<{ mcpServers: (typeof jira)[] }>().mcpServers[0]!.headers[0]!.value).toBe(
      SECRET_MASK,
    )
    await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet',
      payload: { mcpServers: { jira: ['dev'] } },
    })
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Lien Jira' },
    })
    const ticketId = created.json<Ticket>().id
    const contextOf = async (role: 'dev' | 'spec') => {
      const run = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/carnet/tickets/${ticketId}/runs`,
          payload: { role },
        })
      ).json<AgentRun>()
      const ctx = await until(async () => runner.contexts.find((c) => c.run.id === run.id), Boolean)
      await app.inject({ method: 'POST', url: `/api/runs/${run.id}/cancel` })
      await until(
        () => get<AgentRun>(`/api/runs/${run.id}`),
        (r) => r.status === 'cancelled',
      )
      return ctx!
    }

    // The agent gets the secret in clear.
    expect((await contextOf('dev')).mcpServers).toEqual([jira])
    expect((await contextOf('spec')).mcpServers).toEqual([])

    // Deleted from the catalog: gone from the project too.
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { mcpServers: [] } })
    await until(
      () => get<Project>('/api/projects/carnet'),
      (p) => Object.keys(p.mcpServers).length === 0,
    )
  })

  it('installs the skills of the role in the worktree, out of git, and swaps them with the role', async () => {
    for (const name of ['tdd', 'checklist']) {
      const created = await app.inject({
        method: 'POST',
        url: '/api/skills',
        payload: { content: `---\nname: ${name}\ndescription: Skill ${name}\n---\n\nSteps.\n` },
      })
      expect(created.statusCode).toBe(201)
    }
    await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet',
      payload: { skills: { tdd: ['dev'], checklist: ['review'] } },
    })
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Skills' },
    })
    const ticketId = created.json<Ticket>().id
    const workdirOf = async (role: 'dev' | 'review' | 'spec') => {
      const run = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/carnet/tickets/${ticketId}/runs`,
          payload: { role },
        })
      ).json<AgentRun>()
      const ctx = await until(async () => runner.contexts.find((c) => c.run.id === run.id), Boolean)
      await app.inject({ method: 'POST', url: `/api/runs/${run.id}/cancel` })
      await until(
        () => get<AgentRun>(`/api/runs/${run.id}`),
        (r) => r.status === 'cancelled',
      )
      return { workdir: ctx!.workdir, run }
    }
    const status = (cwd: string) =>
      execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd }).toString()

    const dev = await workdirOf('dev')
    expect(existsSync(join(dev.workdir, '.claude/skills/tdd/SKILL.md'))).toBe(true)
    expect(existsSync(join(dev.workdir, '.claude/skills/checklist'))).toBe(false)
    expect(status(dev.workdir)).toBe('')
    const events = await get<{ text: string }[]>(`/api/runs/${dev.run.id}/events`)
    expect(events.map((e) => e.text)).toContain('Skills installés : .claude/skills/tdd')
    const diff = await get<{ files: unknown[] }>(`/api/projects/carnet/tickets/${ticketId}/diff`)
    expect(diff.files).toEqual([])

    // Review: the dev skills give way to the review ones.
    const review = await workdirOf('review')
    expect(existsSync(join(review.workdir, '.claude/skills/tdd'))).toBe(false)
    expect(existsSync(join(review.workdir, '.claude/skills/checklist/SKILL.md'))).toBe(true)

    // Spec: none enabled.
    const spec = await workdirOf('spec')
    expect(existsSync(join(spec.workdir, '.claude/skills/checklist'))).toBe(false)

    // Deleted from the library: gone from the project too.
    await app.inject({ method: 'DELETE', url: '/api/skills/tdd' })
    await until(
      () => get<Project>('/api/projects/carnet'),
      (p) => !('tdd' in p.skills),
    )
  })
})

describe('archiving', () => {
  it('archives a done ticket only, and moving it out of Done unarchives it', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Archive me' },
    })
    const { id } = created.json<Ticket>()
    const url = `/api/projects/carnet/tickets/${id}`
    const archive = () => app.inject({ method: 'POST', url: `${url}/archive` })

    expect((await archive()).statusCode).toBe(409)

    await app.inject({ method: 'PATCH', url, payload: { status: 'done' } })
    const archived = await archive()
    expect(archived.statusCode).toBe(200)
    expect(archived.json<Ticket>()).toMatchObject({ status: 'done' })
    expect(archived.json<Ticket>().archivedAt).toBeDefined()
    expect(archived.json<Ticket>().doneAt).toBeDefined()

    const unarchived = await app.inject({ method: 'POST', url: `${url}/unarchive` })
    expect(unarchived.json<Ticket>()).toMatchObject({ status: 'done' })
    expect(unarchived.json<Ticket>().archivedAt).toBeUndefined()

    await archive()
    const moved = await app.inject({ method: 'PATCH', url, payload: { status: 'backlog' } })
    expect(moved.json<Ticket>().archivedAt).toBeUndefined()
    expect(moved.json<Ticket>().doneAt).toBeUndefined()
  })

  it('stores the archiving delay of the project', async () => {
    expect((await get<Project>('/api/projects/carnet')).archiveAfterDays).toBe(7)
    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet',
      payload: { archiveAfterDays: 0 },
    })
    expect(patched.json<Project>().archiveAfterDays).toBe(0)
    await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet',
      payload: { archiveAfterDays: 7 },
    })
  })
})

describe('suppression d’un projet', () => {
  it('runs a custom workflow: another profile, rework on send back, removed columns', async () => {
    const patchWorkflow = (payload: object) =>
      app.inject({ method: 'PATCH', url: '/api/projects/carnet', payload })
    const audit = templateWorkflow('audit')
    expect((await patchWorkflow({ workflow: audit })).statusCode).toBe(200)
    const project = await get<Project>('/api/projects/carnet')
    // No harness installed here: the profile names none, its run takes the first ready one.
    expect(project.defaultAgents['security-audit']).toBeUndefined()

    // A ticket can only go in a column of the workflow.
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Nowhere', status: 'qa' },
    })
    expect(unknown.statusCode).toBe(400)

    const created = await app.inject({
      method: 'POST',
      url: '/api/projects/carnet/tickets',
      payload: { title: 'Audit me' },
    })
    const ticket = created.json<Ticket>()
    expect(ticket.status).toBe('backlog')
    const transition = (payload: TransitionBody) =>
      app.inject({
        method: 'POST',
        url: `/api/projects/carnet/tickets/${ticket.id}/transition`,
        payload,
      })

    // The column's agent runs with its profile's rights.
    const before = runner.contexts.length
    const started = (await transition({ to: 'security' })).json<{ run: AgentRun }>().run
    expect(started.role).toBe('security-audit')
    expect(started.agent).toBe('claude')
    await until(
      async () => runner.contexts.length,
      (n) => n === before + 1,
    )
    expect(runner.contexts.at(-1)!.access).toBe('execute')
    expect(runner.contexts.at(-1)!.systemPrompt).toContain("Tu es l'agent d'audit sécurité.")

    // Sent back from the audit: the dev agent gets the rework prompt.
    const sentBack = await transition({ to: 'dev', run: { instructions: '- XSS in the title' } })
    await until(
      async () => runner.contexts.length,
      (n) => n === before + 2,
    )
    expect(runner.contexts.at(-1)!.prompt).toContain('Le ticket revient de review.')
    await app.inject({
      method: 'POST',
      url: `/api/runs/${sentBack.json<{ run: AgentRun }>().run.id}/cancel`,
    })
    await transition({ to: 'security', run: false })

    // Removing the audit column needs a place for its tickets.
    const withoutAudit = {
      ...audit,
      columns: audit.columns.filter((c) => c.id !== 'security'),
    }
    expect((await patchWorkflow({ workflow: withoutAudit })).statusCode).toBe(409)
    const moved = await patchWorkflow({
      workflow: withoutAudit,
      columnMoves: { security: 'ready' },
    })
    expect(moved.statusCode).toBe(200)
    expect((await get<Ticket>(`/api/projects/carnet/tickets/${ticket.id}`)).status).toBe('ready')

    // A column only launches a profile of the library, which cannot leave it any more.
    const library = (await get<{ agentProfiles: AgentProfile[] }>('/api/settings')).agentProfiles
    const saveProfiles = (agentProfiles: AgentProfile[]) =>
      app.inject({ method: 'PATCH', url: '/api/settings', payload: { agentProfiles } })
    const withQa = {
      ...audit,
      columns: audit.columns.map((c) => (c.id === 'security' ? { ...c, agent: 'qa' } : c)),
    }
    const refused = await patchWorkflow({ workflow: withQa })
    expect(refused.statusCode).toBe(400)
    expect(refused.json()).toMatchObject({ code: 'agentProfileUnknown' })
    const review = library.find((p) => p.id === 'review')!
    await saveProfiles([...library, { ...review, id: 'qa', name: 'QA' }])
    expect((await patchWorkflow({ workflow: withQa })).statusCode).toBe(200)
    expect((await saveProfiles(library)).statusCode).toBe(409)
    await patchWorkflow({ workflow: DEFAULT_WORKFLOW, columnMoves: {} })
    expect((await saveProfiles(library)).statusCode).toBe(200)
  })

  it('refuse tant que des agents tournent, puis efface le projet et ses fichiers', async () => {
    const refused = await app.inject({ method: 'DELETE', url: '/api/projects/carnet' })
    expect(refused.statusCode).toBe(409)

    const active = await get<AgentRun[]>(
      '/api/runs?projectId=carnet&status=queued,running,waiting_input',
    )
    for (const run of active)
      await app.inject({ method: 'POST', url: `/api/runs/${run.id}/cancel` })
    await until(
      () => get<AgentRun[]>('/api/runs?projectId=carnet&status=queued,running,waiting_input'),
      (r) => r.length === 0,
    )

    const deleted = await app.inject({ method: 'DELETE', url: '/api/projects/carnet' })
    expect(deleted.statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: '/api/projects/carnet' })).statusCode).toBe(404)
    expect(await get<AgentRun[]>('/api/runs?projectId=carnet')).toEqual([])
    expect(existsSync(join(dir, 'data', 'repos', 'carnet'))).toBe(false)
    expect(existsSync(join(dir, 'data', 'worktrees', 'carnet'))).toBe(false)
    expect(existsSync(join(dir, 'data', 'projects', 'carnet'))).toBe(false)
  })
})
