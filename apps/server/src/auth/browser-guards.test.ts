import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { hostName, isSameOrigin } from './browser-guards.js'
import { fakeSso, OIDC, testConfig } from './testing.js'

describe('isSameOrigin', () => {
  it('accepts the page of the host addressed, directly or behind a proxy', () => {
    expect(isSameOrigin({ host: 'localhost:5173' })).toBe(true)
    expect(isSameOrigin({ host: 'localhost:5173', origin: 'http://localhost:5173' })).toBe(true)
    expect(
      isSameOrigin({
        host: 'kanbrigade:3000',
        'x-forwarded-host': 'kanbrigade.example.com',
        origin: 'https://kanbrigade.example.com',
      }),
    ).toBe(true)
  })

  it('refuses another site, another port and opaque origins', () => {
    expect(isSameOrigin({ host: 'localhost:3000', origin: 'https://evil.example' })).toBe(false)
    expect(isSameOrigin({ host: 'localhost:3000', origin: 'http://localhost:8080' })).toBe(false)
    expect(isSameOrigin({ host: 'localhost:3000', origin: 'null' })).toBe(false)
  })
})

describe('hostName', () => {
  it('reads the name of a Host header', () => {
    expect(hostName('Kanban.LAN:3000')).toBe('kanban.lan')
    expect(hostName('[::1]:3000')).toBe('::1')
    expect(hostName('192.168.1.10')).toBe('192.168.1.10')
    expect(hostName(undefined)).toBeUndefined()
    expect(hostName('a b')).toBeUndefined()
  })
})

describe('browser guards', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-origin-'))
  let app: App

  beforeAll(async () => {
    app = await buildApp(testConfig(dir, { multiUser: false }), { runners: [] })
    await app.ready()
  })

  afterAll(async () => {
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const settings = (origin?: string) =>
    app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { host: 'localhost:3000', ...(origin && { origin }) },
      payload: { language: 'en' },
    })

  it('refuses a change sent from another site', async () => {
    expect((await settings('https://evil.example')).statusCode).toBe(403)
    expect((await settings('http://localhost:3000')).statusCode).toBe(200)
    expect((await settings()).statusCode).toBe(200)
  })

  it('refuses a WebSocket opened from another site', async () => {
    const response = await app.inject({
      url: '/ws',
      headers: {
        host: 'localhost:3000',
        origin: 'https://evil.example',
        connection: 'Upgrade',
        upgrade: 'websocket',
      },
    })
    expect(response.statusCode).toBe(403)
  })

  it('sends the security headers', async () => {
    const response = await app.inject({ url: '/api/health' })
    expect(response.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'same-origin',
    })
    expect(response.headers['content-security-policy']).toContain("script-src 'self';")
  })

  it('leaves reading alone: the same-origin policy protects it', async () => {
    const response = await app.inject({
      url: '/api/settings',
      headers: { host: 'localhost:3000', origin: 'https://evil.example' },
    })
    expect(response.statusCode).toBe(200)
  })
})

describe('host guard', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-host-'))
  let app: App

  beforeAll(async () => {
    app = await buildApp(
      { ...testConfig(dir, { multiUser: false }), allowedHosts: ['kanban.lan'] },
      { runners: [] },
    )
    await app.ready()
  })

  afterAll(async () => {
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const read = (host: string, headers: Record<string, string> = {}) =>
    app.inject({ url: '/api/settings', headers: { host, ...headers } })

  it('answers localhost, the IP addresses and ALLOWED_HOSTS', async () => {
    for (const host of ['localhost:3000', 'app.localhost', '127.0.0.1:3000', '[::1]:3000']) {
      expect((await read(host)).statusCode, host).toBe(200)
    }
    expect((await read('192.168.1.10:3000')).statusCode).toBe(200)
    expect((await read('KANBAN.lan:3000')).statusCode).toBe(200)
  })

  it('refuses another name, even claiming a known one as forwarded host', async () => {
    expect((await read('evil.example:3000')).statusCode).toBe(403)
    expect(
      (await read('evil.example:3000', { 'x-forwarded-host': 'localhost:3000' })).statusCode,
    ).toBe(403)
  })

  it('answers the public address of the settings', async () => {
    expect((await read('kanbrigade.example.com')).statusCode).toBe(403)
    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { publicUrl: 'https://kanbrigade.example.com' },
    })
    expect(patch.statusCode).toBe(200)
    expect((await read('kanbrigade.example.com')).statusCode).toBe(200)
  })
})

describe('host guard in multi-user mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-host-multi-'))
  let app: App

  beforeAll(async () => {
    app = await buildApp(testConfig(dir, { multiUser: true, oidc: OIDC }), {
      runners: [],
      oidc: fakeSso,
    })
    await app.ready()
  })

  afterAll(async () => {
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('is left to the session cookie', async () => {
    const response = await app.inject({ url: '/api/health', headers: { host: 'any.example' } })
    expect(response.statusCode).toBe(200)
  })
})
