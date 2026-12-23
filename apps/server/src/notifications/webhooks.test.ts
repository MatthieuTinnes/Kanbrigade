import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_USER_ID,
  SECRET_MASK,
  type NotificationWebhook,
  type NotificationWebhookBody,
} from '@kanbrigade/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { testConfig } from '../auth/testing.js'
import { openDatabase } from '../db/client.js'
import { users } from '../db/schema.js'
import { webhookRequest } from './webhook-request.js'
import { WebhookService } from './webhook-service.js'

const message = { title: '#7 · CI failed', body: 'Login', url: '/p/p1/tickets/7' }

describe('webhookRequest', () => {
  it('posts to the message endpoint of Gotify, with the token in a header', () => {
    const target = { type: 'gotify' as const, url: 'https://push.lan/gotify/', token: 'A1' }
    expect(webhookRequest(target, message, 'https://kb.lan/')).toEqual({
      url: 'https://push.lan/gotify/message',
      headers: { 'x-gotify-key': 'A1' },
      body: {
        title: '#7 · CI failed',
        message: 'Login',
        extras: { 'client::notification': { click: { url: 'https://kb.lan/p/p1/tickets/7' } } },
      },
    })
    const pasted = { ...target, url: 'https://push.lan/message?token=A1' }
    expect(webhookRequest(pasted, message, '').url).toBe('https://push.lan/message')
  })

  it('publishes to ntfy as JSON, at the root of the server', () => {
    const target = { type: 'ntfy' as const, url: 'https://ntfy.sh/my-topic', token: '' }
    expect(webhookRequest(target, { ...message, body: '' }, 'https://kb.lan')).toEqual({
      url: 'https://ntfy.sh/',
      headers: {},
      body: {
        topic: 'my-topic',
        title: '#7 · CI failed',
        // Never empty: ntfy would show "triggered".
        message: '#7 · CI failed',
        click: 'https://kb.lan/p/p1/tickets/7',
      },
    })
    expect(webhookRequest({ ...target, token: 'tk_1' }, message, '').headers).toEqual({
      authorization: 'Bearer tk_1',
    })
  })

  it('sends Discord an embed that mentions nobody, in the thread of the address', () => {
    const url = 'https://discord.com/api/webhooks/1/abc?thread_id=2'
    const long = { ...message, body: '😀'.repeat(1500) }
    const request = webhookRequest({ type: 'discord', url, token: '' }, long, '')
    expect(request.url).toBe(url)
    expect(request.body).toEqual({
      // Without a public address, no link.
      embeds: [{ title: '#7 · CI failed', description: `${'😀'.repeat(999)}…` }],
      allowed_mentions: { parse: [] },
    })
  })
})

describe('webhookRequest of the messaging apps', () => {
  const tricky = { ...message, title: '#7 · <!here> & "co"', body: 'a < b\n<@U1>' }

  it('sends Slack a text whose title is the link, mentioning nobody', () => {
    const url = 'https://hooks.slack.com/services/T1/B1/s3cret'
    const target = { type: 'slack' as const, url, token: '' }
    expect(webhookRequest(target, tricky, 'https://kb.lan')).toEqual({
      url,
      headers: {},
      body: {
        text: '*<https://kb.lan/p/p1/tickets/7|#7 · &lt;!here&gt; &amp; "co">*\na &lt; b\n&lt;@U1&gt;',
      },
    })
    expect(webhookRequest(target, { ...message, body: '' }, '').body).toEqual({
      text: '*#7 · CI failed*',
    })
  })

  it('sends Teams an adaptive card, with a button only when there is a link', () => {
    const url = 'https://a.logic.azure.com:443/workflows/1/triggers/manual/paths/invoke?sig=s3'
    const target = { type: 'teams' as const, url, token: '' }
    const card = (publicUrl: string) => {
      const { body } = webhookRequest(target, tricky, publicUrl)
      return (body as { attachments: { content: Record<string, unknown> }[] }).attachments[0]!
        .content
    }
    expect(webhookRequest(target, tricky, '').url).toContain('/workflows/1/')
    expect(webhookRequest(target, tricky, '').url).toContain('?sig=s3')
    expect(card('https://kb.lan')).toMatchObject({
      type: 'AdaptiveCard',
      body: [{ text: tricky.title }, { text: 'a < b\n\n<@U1>' }],
      actions: [{ type: 'Action.OpenUrl', url: 'https://kb.lan/p/p1/tickets/7' }],
    })
    expect(card('')).not.toHaveProperty('actions')
  })

  it('sends Telegram an escaped HTML message through the bot', () => {
    const target = {
      type: 'telegram' as const,
      url: 'https://api.telegram.org',
      token: '12:Ab-c_d',
      chatId: '-100',
    }
    expect(webhookRequest(target, tricky, 'https://kb.lan')).toEqual({
      url: 'https://api.telegram.org/bot12:Ab-c_d/sendMessage',
      headers: {},
      body: {
        chat_id: '-100',
        text: '<b><a href="https://kb.lan/p/p1/tickets/7">#7 · &lt;!here&gt; &amp; "co"</a></b>\na &lt; b\n&lt;@U1&gt;',
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      },
    })
  })
})

describe('webhookRequest of a custom webhook', () => {
  const target = { type: 'custom' as const, url: 'https://hooks.lan/a?key=1', token: '' }

  it('sends the default body, with an empty link when there is none', () => {
    expect(webhookRequest(target, message, '')).toEqual({
      url: 'https://hooks.lan/a?key=1',
      headers: {},
      body: { title: '#7 · CI failed', message: 'Login', url: '' },
    })
  })

  it('fills the texts of the body, whatever the message holds', () => {
    const body = '{"text":"{{ title }}: {{message}}","n":5,"tags":["{{url}}","{{other}}"]}'
    const headers = [{ name: 'Content-Type', value: 'application/x' }]
    const tricky = { ...message, body: 'say "hi"\n{{url}} $& \\' }
    expect(webhookRequest({ ...target, body, headers }, tricky, 'https://kb.lan')).toEqual({
      url: target.url,
      headers: { 'content-type': 'application/x' },
      body: {
        text: '#7 · CI failed: say "hi"\n{{url}} $& \\',
        n: 5,
        tags: ['https://kb.lan/p/p1/tickets/7', '{{other}}'],
      },
    })
  })
})

describe('webhook routes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-webhooks-'))
  const received: { url: string; headers: IncomingHttpHeaders; body: unknown }[] = []
  let status = 200
  let service: Server
  let base: string
  let app: App

  beforeAll(async () => {
    service = createServer((request, response) => {
      let data = ''
      request.on('data', (chunk) => (data += chunk))
      request.on('end', () => {
        received.push({ url: request.url!, headers: request.headers, body: JSON.parse(data) })
        response.writeHead(status, { location: '/elsewhere' }).end('{}')
      })
    })
    await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
    base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`
    app = await buildApp(testConfig(dir, { multiUser: false }), { runners: [] })
  }, 20_000)

  afterAll(async () => {
    await app.close()
    await new Promise((done) => service.close(done))
    rmSync(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    received.length = 0
    status = 200
  })

  const url = (id = '', rest = '') => `/api/notification-webhooks${id && `/${id}`}${rest}`
  const add = (payload: NotificationWebhookBody) =>
    app.inject({ method: 'POST', url: url(), payload })
  const test = (id: string) => app.inject({ method: 'POST', url: url(id, '/test') })

  it('hides the secrets, and keeps those sent back masked', async () => {
    const created = await add({ type: 'discord', url: `${base}/api/webhooks/12/s3cret` })
    expect(created.statusCode).toBe(201)
    const webhook = created.json<NotificationWebhook>()
    expect(webhook.url).toBe(`${base}/api/webhooks/12/${SECRET_MASK}`)

    const { type, url: masked } = webhook
    const renamed = await app.inject({
      method: 'PUT',
      url: url(webhook.id),
      payload: { type, url: masked, name: 'Team' },
    })
    expect(renamed.json()).toEqual({ ...webhook, name: 'Team' })
    expect((await test(webhook.id)).statusCode).toBe(204)
    expect(received[0]!.url).toBe('/api/webhooks/12/s3cret')

    // The mask stands for the secret of the same service only.
    const other = { type: 'gotify', url: base, token: SECRET_MASK }
    const changed = await app.inject({ method: 'PUT', url: url(webhook.id), payload: other })
    expect(changed.json()).toMatchObject({ code: 'gotifyTokenRequired' })

    expect((await app.inject({ method: 'DELETE', url: url(webhook.id) })).statusCode).toBe(204)
    expect((await app.inject({ url: url() })).json()).toEqual([])
    expect((await test(webhook.id)).json()).toMatchObject({ code: 'webhookNotFound' })
  })

  it('sends a custom webhook its headers and body, both kept when it is renamed', async () => {
    const body = '{"text":"{{message}}"}'
    const headers = [{ name: 'Authorization', value: 'Bearer s3cret' }]
    const created = await add({ type: 'custom', url: `${base}/hook/s3cret?k=1`, headers, body })
    const webhook = created.json<NotificationWebhook>()
    expect(webhook).toMatchObject({
      url: `${base}/${SECRET_MASK}`,
      headers: [{ name: 'Authorization', value: SECRET_MASK }],
      body,
    })
    const { id, ...form } = webhook
    const put = (payload: object) => app.inject({ method: 'PUT', url: url(id), payload })
    expect((await put({ ...form, name: 'Slack' })).statusCode).toBe(200)
    expect((await test(id)).statusCode).toBe(204)
    expect(received).toEqual([
      {
        url: '/hook/s3cret?k=1',
        headers: expect.objectContaining({
          authorization: 'Bearer s3cret',
          'content-type': 'application/json',
        }),
        body: { text: 'Notifications reach this service.' },
      },
    ])
    // The hidden part of an address does not follow to another host.
    const moved = await put({ ...form, url: `https://other.lan/${SECRET_MASK}` })
    expect(moved.json()).toMatchObject({ code: 'webhookUrlMasked' })
  })

  it.each([
    [
      { type: 'slack', url: '/services/T1/B1/s3cret' },
      { url: `/${SECRET_MASK}`, token: '' },
      '/services/T1/B1/s3cret',
    ],
    [
      { type: 'teams', url: '/workflows/1/invoke?sig=s3cret' },
      { url: `/${SECRET_MASK}`, token: '' },
      '/workflows/1/invoke?sig=s3cret',
    ],
    [
      { type: 'telegram', url: '', token: '12:s3cret', chatId: '@news' },
      { url: '', token: SECRET_MASK, chatId: '@news' },
      '/bot12:s3cret/sendMessage',
    ],
  ] satisfies [NotificationWebhookBody, Partial<NotificationWebhook>, string][])(
    'hides the secrets of %o and keeps them when it is renamed',
    async (body, shown, path) => {
      const created = await add({ ...body, url: base + body.url })
      const { id, ...form } = created.json<NotificationWebhook>()
      expect(form).toMatchObject({ ...shown, url: base + shown.url })
      const payload = { ...form, name: 'Team' }
      const renamed = await app.inject({ method: 'PUT', url: url(id), payload })
      expect(renamed.json()).toEqual({ id, ...payload })
      expect((await test(id)).statusCode).toBe(204)
      expect(received.map((r) => r.url)).toEqual([path])
    },
  )

  it('tells why a test failed, without following a redirect', async () => {
    const { id, token } = (
      await add({ type: 'gotify', url: base, token: 'A1' })
    ).json<NotificationWebhook>()
    expect(token).toBe(SECRET_MASK)
    for (const refused of [401, 302]) {
      status = refused
      const response = await test(id)
      expect(response.statusCode).toBe(502)
      expect(response.json()).toMatchObject({
        code: 'webhookRefused',
        params: { status: refused },
      })
    }
    expect(received.map((r) => [r.url, r.headers['x-gotify-key']])).toEqual([
      ['/message', 'A1'],
      ['/message', 'A1'],
    ])
    await app.inject({
      method: 'PUT',
      url: url(id),
      payload: { type: 'gotify', url: 'http://127.0.0.1:1', token },
    })
    expect((await test(id)).json()).toMatchObject({ code: 'webhookUnreachable' })
  })

  it.each([
    [{ type: 'gotify', url: 'https://push.lan' }, 'gotifyTokenRequired'],
    [{ type: 'gotify', url: 'file:///etc/passwd', token: 'a' }, 'httpUrlExpected'],
    [{ type: 'gotify', url: 'https://me:pw@push.lan', token: 'a' }, 'httpUrlExpected'],
    [{ type: 'ntfy', url: 'https://ntfy.sh' }, 'ntfyTopicExpected'],
    [{ type: 'discord', url: 'https://discord.com/channels/1' }, 'discordWebhookExpected'],
    [{ type: 'slack', url: 'https://hooks.slack.com/T1' }, 'slackWebhookExpected'],
    [{ type: 'slack', url: `https://hooks.slack.com/${SECRET_MASK}` }, 'webhookUrlMasked'],
    [{ type: 'teams', url: 'https://a.webhook.office.com/webhookb2/1' }, 'teamsConnectorRetired'],
    [
      { type: 'telegram', url: 'https://api.telegram.org', token: 'bot', chatId: '1' },
      'telegramTokenExpected',
    ],
    [
      { type: 'telegram', url: 'https://api.telegram.org', token: SECRET_MASK, chatId: '1' },
      'telegramTokenExpected',
    ],
    [
      { type: 'telegram', url: 'https://api.telegram.org', token: '12:a', chatId: 'news' },
      'telegramChatExpected',
    ],
    [{ type: 'custom', url: 'https://a.lan', body: '{"a": {{title}}}' }, 'webhookBodyInvalid'],
    [{ type: 'custom', url: 'https://a.lan', body: '"text"' }, 'webhookBodyInvalid'],
    [
      { type: 'custom', url: 'https://a.lan', headers: [{ name: 'X-A', value: 'a\nb' }] },
      'webhookHeaderInvalid',
    ],
  ] satisfies [NotificationWebhookBody, string][])('refuses %o', async (body, code) => {
    const response = await add(body)
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ code })
  })
})

describe('WebhookService', () => {
  it('reaches the webhooks of the user only, whatever another one answers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-webhook-service-'))
    const db = openDatabase({
      dbFile: join(dir, 'kanbrigade.db'),
      migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
    })
    db.insert(users)
      .values({ id: 'bob', issuer: 'https://sso', subject: 'bob', login: 'bob', name: 'Bob' })
      .run()
    const paths: string[] = []
    const service = createServer((request, response) => {
      paths.push(request.url!)
      response.writeHead(request.url!.includes('/broken') ? 500 : 204).end()
    })
    await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
    const base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`
    const warnings: unknown[] = []
    const webhooks = new WebhookService(db, () => '', {
      warn: (...args: unknown[]) => warnings.push(args),
    })
    try {
      webhooks.create(DEFAULT_USER_ID, { type: 'discord', url: `${base}/webhooks/1/broken` })
      webhooks.create(DEFAULT_USER_ID, { type: 'discord', url: `${base}/webhooks/2/fine` })
      const bobs = webhooks.create('bob', { type: 'discord', url: `${base}/webhooks/3/bob` })
      await webhooks.notify(DEFAULT_USER_ID, message)
      expect(paths.sort()).toEqual(['/webhooks/1/broken', '/webhooks/2/fine'])
      expect(warnings).toHaveLength(1)
      expect(JSON.stringify(warnings)).not.toContain('/webhooks/')
      expect(() => webhooks.remove(DEFAULT_USER_ID, bobs.id)).toThrow('Webhook not found')
    } finally {
      await new Promise((done) => service.close(done))
      db.$client.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
