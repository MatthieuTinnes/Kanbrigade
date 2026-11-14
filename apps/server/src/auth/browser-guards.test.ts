import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { isSameOrigin } from './browser-guards.js'
import { testConfig } from './testing.js'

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
  })

  it('leaves reading alone: the same-origin policy protects it', async () => {
    const response = await app.inject({
      url: '/api/settings',
      headers: { host: 'localhost:3000', origin: 'https://evil.example' },
    })
    expect(response.statusCode).toBe(200)
  })
})
