import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_USER_ID,
  DEFAULT_WORKFLOW,
  type AgentQuestion,
  type AutomationNotify,
  type PushDevice,
  type PushMessage,
  type ServerEvent,
  type Ticket,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { testConfig } from '../auth/testing.js'
import { openDatabase, type Db } from '../db/client.js'
import { EventBus } from '../events/event-bus.js'
import type { ProjectService } from '../projects/project-service.js'
import { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import { PushNotifier } from './push-notifier.js'
import { PushService, type PushSender, type PushTarget } from './push-service.js'

/** Records what is sent; endpoints listed in `gone` answer 410 like an expired subscription. */
class FakeSender implements PushSender {
  readonly sent: { endpoint: string; message: PushMessage }[] = []
  readonly gone = new Set<string>()

  async send(target: PushTarget, message: PushMessage) {
    if (this.gone.has(target.endpoint)) {
      throw Object.assign(new Error('Gone'), { statusCode: 410 })
    }
    this.sent.push({ endpoint: target.endpoint, message })
  }
}

const subscription = (endpoint: string, label = 'Firefox · Linux') => ({
  endpoint,
  keys: { p256dh: 'BPublicKey', auth: 'secret' },
  label,
})

const silent = { warn: () => undefined } as unknown as FastifyBaseLogger

describe('push routes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-push-'))
  const sender = new FakeSender()
  let app: App

  beforeAll(async () => {
    app = await buildApp(testConfig(dir, { multiUser: false }), {
      runners: [],
      pushSender: sender,
    })
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    sender.sent.length = 0
    sender.gone.clear()
  })

  // A second app is built: slower than the default 5 s when the whole suite runs at once.
  it('serves the same VAPID key after a restart', { timeout: 20_000 }, async () => {
    const { publicKey } = (await app.inject({ url: '/api/push/key' })).json<{ publicKey: string }>()
    expect(publicKey).toMatch(/^[\w-]{80,}$/)
    const again = await buildApp(testConfig(dir, { multiUser: false }), { runners: [] })
    try {
      expect((await again.inject({ url: '/api/push/key' })).json()).toEqual({ publicKey })
    } finally {
      await again.close()
    }
  })

  it('records a device once, sends the test in the user’s language and forgets it', async () => {
    const add = () =>
      app.inject({
        method: 'POST',
        url: '/api/push/devices',
        payload: subscription('https://push.example/a'),
      })
    expect((await add()).statusCode).toBe(201)
    const device = (await add()).json<PushDevice>()
    const list = (await app.inject({ url: '/api/push/devices' })).json<PushDevice[]>()
    expect(list).toEqual([device])
    expect(device).toMatchObject({ label: 'Firefox · Linux', endpoint: 'https://push.example/a' })

    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { language: 'fr' } })
    const test = await app.inject({ method: 'POST', url: '/api/push/test' })
    expect(test.json()).toEqual({ sent: 1 })
    expect(sender.sent[0]!.message.body).toBe('Les notifications arrivent bien sur cet appareil.')

    const removed = await app.inject({ method: 'DELETE', url: `/api/push/devices/${device.id}` })
    expect(removed.statusCode).toBe(204)
    expect((await app.inject({ url: '/api/push/devices' })).json()).toEqual([])
    const again = await app.inject({ method: 'DELETE', url: `/api/push/devices/${device.id}` })
    expect(again.statusCode).toBe(404)
  })

  it('drops a device whose subscription expired', async () => {
    for (const endpoint of ['https://push.example/b', 'https://push.example/c']) {
      await app.inject({
        method: 'POST',
        url: '/api/push/devices',
        payload: subscription(endpoint),
      })
    }
    sender.gone.add('https://push.example/b')
    expect((await app.inject({ method: 'POST', url: '/api/push/test' })).json()).toEqual({
      sent: 1,
    })
    const left = (await app.inject({ url: '/api/push/devices' })).json<PushDevice[]>()
    expect(left.map((d) => d.endpoint)).toEqual(['https://push.example/c'])
  })

  it('refuses an endpoint that is not https', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/push/devices',
      payload: subscription('http://127.0.0.1:3000/'),
    })
    expect(response.statusCode).toBe(400)
  })
})

describe('PushNotifier', () => {
  let db: Db
  let events: EventBus
  let settings: SettingsService
  let sender: FakeSender
  /** What the other channel (the webhooks) is given. */
  let relayed: [string, string][]
  let moved: (projectId: string, ticket: Ticket, previous: Ticket | undefined) => void
  /** Choices of the automation behind the events, if one is. */
  let notify: AutomationNotify | undefined
  const owners: Record<string, string> = { p1: DEFAULT_USER_ID }

  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-notifier-'))
    db = openDatabase({
      dbFile: join(dir, 'kanbrigade.db'),
      migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
    })
    events = new EventBus()
    settings = new SettingsService(db)
    sender = new FakeSender()
    const push = new PushService(db, { publicKey: 'k', privateKey: 'k' }, sender, silent)
    push.subscribe(DEFAULT_USER_ID, subscription('https://push.example/phone'))
    const tickets = {
      onStatusChange: (listener: typeof moved) => (moved = listener),
    } as unknown as TicketService
    const projects = {
      get: () => ({
        workflow: {
          ...DEFAULT_WORKFLOW,
          columns: DEFAULT_WORKFLOW.columns.map((c) =>
            c.id === 'review' ? { ...c, title: 'Relecture' } : c,
          ),
        },
      }),
    } as unknown as ProjectService
    const audience = {
      ownerOf: (id: string) => owners[id],
      projectOfRun: () => undefined,
      projectOfConversation: () => undefined,
    }
    relayed = []
    notify = undefined
    const automations = { notifyOf: () => notify }
    const webhooks = {
      notify: async (userId: string, message: PushMessage) =>
        void relayed.push([userId, message.title]),
    }
    const channels = [push, webhooks]
    new PushNotifier(events, tickets, projects, settings, automations, channels, audience, silent)
  })

  const flush = () => new Promise((r) => setTimeout(r, 10))

  const question = (role: string): AgentQuestion => ({
    id: 'q1',
    runId: 'r1',
    projectId: 'p1',
    subject: { kind: 'ticket', ticketId: 7 },
    ticketId: 7,
    ticketTitle: 'Login',
    agent: 'claude',
    role,
    question: 'Which provider?',
    options: [],
    multiSelect: false,
    createdAt: new Date().toISOString(),
  })

  it('sends a question to the project owner’s devices and webhooks, opening the ticket', async () => {
    events.publish({ type: 'agent.question', question: question('spec') })
    await flush()
    expect(sender.sent).toEqual([
      {
        endpoint: 'https://push.example/phone',
        message: {
          title: '#7 · question from the Spec agent',
          body: 'Which provider?',
          url: '/p/p1/tickets/7',
          tag: 'question:q1',
        },
      },
    ])
    expect(relayed).toEqual([[DEFAULT_USER_ID, '#7 · question from the Spec agent']])
  })

  it('tells what an automation needs or did, and where a run without a ticket is', async () => {
    events.publish({
      type: 'automation.notice',
      projectId: 'p1',
      reason: 'approval',
      automationId: 'a1',
      automationName: 'Merge bumps',
      title: 'Update vue',
      executionId: 'e1',
    })
    const asked = {
      ...question('spec'),
      ticketId: 0,
      ticketTitle: 'Weekly audit',
      subject: { kind: 'project' as const },
    }
    events.publish({ type: 'agent.question', question: asked })
    await flush()
    expect(sender.sent.map((s) => s.message)).toEqual([
      {
        title: 'Merge bumps · merge to approve',
        body: 'Update vue',
        url: '/p/p1/automations/executions/e1',
        tag: 'automation:e1',
      },
      expect.objectContaining({
        title: 'Weekly audit · question from the Spec agent',
        url: '/runs/r1',
      }),
    ])
  })

  describe('of an automation', () => {
    type Notice = Extract<ServerEvent, { type: 'automation.notice' }>
    const notice = (reason: Notice['reason'], result?: Notice['result']) =>
      events.publish({
        type: 'automation.notice',
        projectId: 'p1',
        reason,
        automationId: 'a1',
        automationName: 'Audit',
        title: 'Audit',
        executionId: 'e1',
        result,
      })
    const titles = async () => {
      await flush()
      return sender.sent.splice(0).map((s) => s.message.title)
    }
    /** All an execution on the pull request of a ticket may cause. */
    const everything = () => {
      const asked = question('spec')
      const { runId, projectId, subject, ticketId, ticketTitle, agent, createdAt } = asked
      const review = { runId, projectId, subject, ticketId, agent, createdAt }
      events.publish({ type: 'agent.question', question: asked })
      events.publish({ type: 'review.done', review: { ...review, summary: 'Fine.', remarks: [] } })
      events.publish({ type: 'pr.merged', projectId, ticketId, ticketTitle, url: 'https://pr' })
      for (const reason of ['approval', 'merged', 'done', 'failed', 'limit'] as const) {
        notice(reason)
      }
    }

    it('follows the settings by default, which leave out the results', async () => {
      notify = { mode: 'settings', on: ['done'] }
      everything()
      expect(await titles()).toEqual([
        '#7 · question from the Spec agent',
        '#7 · review done',
        '#7 · pull request merged',
        'Audit · merge to approve',
        'Audit · PR merged',
        'Audit · failed',
        'Audit · daily limit reached',
      ])
    })

    it('replaces the settings with its own choices, without telling a result twice', async () => {
      const { notifyOn } = settings.forUser(DEFAULT_USER_ID)
      settings.update(
        DEFAULT_USER_ID,
        { notifyOn: { ...notifyOn, question: false, automation: false } },
        { admin: true },
      )
      notify = { mode: 'custom', on: ['question', 'done'] }
      everything()
      expect(await titles()).toEqual([
        '#7 · question from the Spec agent',
        'Audit · PR merged',
        'Audit · done',
      ])
      notify = { mode: 'none', on: ['question', 'done'] }
      everything()
      expect(await titles()).toEqual([])
    })

    it('says what the execution gave, in the user’s language', async () => {
      notify = { mode: 'custom', on: ['done'] }
      notice('done', { tickets: 2 })
      notice('done', { code: 'reviewPublished', tickets: 1 })
      notice('done', { code: 'ticketCreated', ticketId: 12, tickets: 0 })
      expect(await titles()).toEqual([
        'Audit · done, 2 tickets created',
        'Audit · review done, 1 ticket created',
        'Audit · ticket #12 created',
      ])
      settings.update(DEFAULT_USER_ID, { language: 'fr' }, { admin: true })
      notice('done', { tickets: 1 })
      notice('done', { code: 'pushed', tickets: 0 })
      expect(await titles()).toEqual(['Audit · terminé, 1 ticket créé', 'Audit · commits poussés'])
    })
  })

  it('follows the owner’s choices and skips projects that are gone', async () => {
    settings.update(
      DEFAULT_USER_ID,
      { notifyOn: { ...settings.forUser(DEFAULT_USER_ID).notifyOn, question: false } },
      { admin: true },
    )
    events.publish({ type: 'agent.question', question: question('spec') })
    events.publish({
      type: 'ci.failed',
      projectId: 'gone',
      ticketId: 1,
      ticketTitle: 'x',
      url: 'https://ci',
      checks: [],
    })
    await flush()
    expect(sender.sent).toEqual([])
  })

  it('tells a ticket’s move by the column’s title, not its edits', async () => {
    settings.update(
      DEFAULT_USER_ID,
      { notifyOn: { ...settings.forUser(DEFAULT_USER_ID).notifyOn, ticketMoved: true } },
      { admin: true },
    )
    const ticket = { id: 3, title: 'Dark mode', status: 'review' } as Ticket
    moved('p1', ticket, undefined)
    moved('p1', ticket, { ...ticket, title: 'Old title' })
    moved('p1', ticket, { ...ticket, status: 'dev' })
    await flush()
    expect(sender.sent.map((s) => [s.message.title, s.message.body])).toEqual([
      ['#3 Dark mode', '→ Relecture'],
    ])
  })
})
