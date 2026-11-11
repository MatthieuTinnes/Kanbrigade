import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AuthSession, DEFAULT_USER_ID } from '@kanbrigade/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { config, type Config } from '../config.js'
import type { OidcConfig } from './auth-config.js'
import { readAuthConfig } from './auth-config.js'
import { LOGIN_COOKIE, SESSION_COOKIE, safeRedirect, ssoProfile } from './auth-service.js'
import type { OidcIdentity, OidcProvider } from './oidc.js'

const OIDC: OidcConfig = {
  issuer: 'https://sso.test',
  clientId: 'kanbrigade',
  clientSecret: 'secret',
  tokenAuthMethod: 'client_secret_basic',
  redirectUri: 'https://kanbrigade.test/api/auth/callback',
  scopes: 'openid profile email groups',
  groupsClaim: 'groups',
  adminGroup: 'admins',
  allowedGroups: ['devs'],
}

/** Who the fake SSO logs in, by authorization code. */
const IDENTITIES: Record<string, OidcIdentity> = {
  alice: {
    issuer: OIDC.issuer,
    subject: 'sub-alice',
    claims: { preferred_username: 'alice', name: 'Alice', email: 'a@t', groups: ['admins'] },
    idToken: 'id-token-alice',
  },
  bob: {
    issuer: OIDC.issuer,
    subject: 'sub-bob',
    claims: { preferred_username: 'bob', groups: ['devs'] },
  },
  eve: { issuer: OIDC.issuer, subject: 'sub-eve', claims: { preferred_username: 'eve' } },
}

/** Callback URLs the fake SSO was handed. */
const exchanged: URL[] = []

const fakeSso: OidcProvider = {
  authorizationUrl: async (checks) =>
    new URL(`https://sso.test/authorize?state=${checks.state}&nonce=${checks.nonce}`),
  exchange: async (callbackUrl) => {
    exchanged.push(callbackUrl)
    const identity = IDENTITIES[callbackUrl.searchParams.get('code') ?? '']
    if (!identity) throw new Error('invalid_grant')
    return identity
  },
  endSessionUrl: async (idToken, back) =>
    new URL(`https://sso.test/logout?id_token_hint=${idToken ?? ''}&back=${back}`),
}

function testConfig(dataDir: string, auth: Config['auth']): Config {
  return {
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
    auth,
  }
}

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-auth-'))
let app: App

beforeAll(async () => {
  app = await buildApp(testConfig(join(dir, 'multi'), { multiUser: true, oidc: OIDC }), {
    runners: [],
    oidc: fakeSso,
  })
  await app.ready()
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

type Response = Awaited<ReturnType<App['inject']>>

const cookie = (response: Response, name: string) => response.cookies.find((c) => c.name === name)

/** Logs in through the fake SSO as the user of `code`. */
async function login(code: string, redirect = '/p/demo') {
  const start = await app.inject({
    url: `/api/auth/login?redirect=${encodeURIComponent(redirect)}`,
  })
  expect(start.statusCode).toBe(302)
  const state = new URL(start.headers.location as string).searchParams.get('state')!
  const loginCookie = cookie(start, LOGIN_COOKIE)!
  expect(loginCookie).toMatchObject({ httpOnly: true, secure: true, path: '/api/auth' })
  const back = await app.inject({
    url: `/api/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: `${LOGIN_COOKIE}=${loginCookie.value}` },
  })
  const session = cookie(back, SESSION_COOKIE)
  return { back, session: session?.value ? `${SESSION_COOKIE}=${session.value}` : undefined }
}

const session = (headers: { cookie?: string } = {}) =>
  app.inject({ url: '/api/auth/session', headers }).then((r) => AuthSession.parse(r.json()))

describe('multi-user mode', () => {
  it('asks for a login on the API and the WebSockets, not on the public routes', async () => {
    expect(await session()).toEqual({ multiUser: true, user: null })
    const projects = await app.inject({ url: '/api/projects' })
    expect(projects.statusCode).toBe(401)
    expect((await app.inject({ url: '/api/docs/json' })).statusCode).toBe(401)
    // Another spelling of the path does not slip through.
    expect((await app.inject({ url: '/api/projects?x=/api/health' })).statusCode).toBe(401)
    await expect(app.injectWS('/ws')).rejects.toThrow(/401/)

    expect((await app.inject({ url: '/api/health' })).statusCode).toBe(200)
    // The QR code links work from the phone: unknown token, but no login asked.
    expect((await app.inject({ url: '/api/apks/token/app.apk' })).statusCode).toBe(404)
    // The interface (here: no build) and the MCP servers have their own rules.
    expect((await app.inject({ url: '/p/demo' })).statusCode).toBe(404)
    // The MCP server checks its own token.
    const mcp = await app.inject({ method: 'POST', url: '/mcp/nope' })
    expect(mcp.body).not.toContain('Authentication required')
  })

  it('logs a user in through the SSO, with the admin role from its groups', async () => {
    const { back, session: alice } = await login('alice')
    expect(back.statusCode).toBe(302)
    expect(back.headers.location).toBe('/p/demo')
    expect(cookie(back, SESSION_COOKIE)).toMatchObject({ httpOnly: true, secure: true, path: '/' })
    expect(exchanged.at(-1)?.origin).toBe('https://kanbrigade.test')

    const me = await session({ cookie: alice })
    expect(me.user).toMatchObject({ login: 'alice', name: 'Alice', email: 'a@t', role: 'admin' })
    expect(
      (await app.inject({ url: '/api/projects', headers: { cookie: alice } })).statusCode,
    ).toBe(200)
    const socket = await app.injectWS('/ws', { headers: { cookie: alice! } })
    socket.terminate()

    // Same SSO identity: same user at the next login.
    const again = await login('alice')
    expect((await session({ cookie: again.session })).user?.id).toBe(me.user?.id)
  })

  it('gives the members of the allowed groups the user role, and refuses the others', async () => {
    const bob = await login('bob')
    expect((await session({ cookie: bob.session })).user).toMatchObject({
      login: 'bob',
      role: 'user',
    })

    const eve = await login('eve')
    expect(eve.back.headers.location).toBe('/?authError=forbidden')
    expect(eve.session).toBeUndefined()
  })

  it('refuses an answer the browser did not ask for', async () => {
    const start = await app.inject({ url: '/api/auth/login' })
    const state = new URL(start.headers.location as string).searchParams.get('state')
    // No login cookie: another browser, or a forged link.
    const forged = await app.inject({ url: `/api/auth/callback?code=alice&state=${state}` })
    expect(forged.headers.location).toBe('/?authError=expired')
    expect(cookie(forged, SESSION_COOKIE)).toBeUndefined()

    const denied = await app.inject({ url: '/api/auth/callback?error=access_denied&state=x' })
    expect(denied.headers.location).toBe('/?authError=denied')
  })

  it('only goes back to a path of the interface', async () => {
    const { back } = await login('alice', '//evil.test/x')
    expect(back.headers.location).toBe('/')
  })

  it('logs out through the SSO and closes the session', async () => {
    const { session: alice } = await login('alice')
    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: alice },
    })
    expect(out.json().redirect).toBe(
      'https://sso.test/logout?id_token_hint=id-token-alice&back=https://kanbrigade.test/',
    )
    expect(cookie(out, SESSION_COOKIE)?.maxAge).toBe(0)
    expect((await session({ cookie: alice })).user).toBeNull()
    expect(
      (await app.inject({ url: '/api/projects', headers: { cookie: alice } })).statusCode,
    ).toBe(401)
  })
})

describe('single-user mode', () => {
  it('needs no login: every request is the default user', async () => {
    const single = await buildApp(testConfig(join(dir, 'single'), { multiUser: false }), {
      runners: [],
    })
    try {
      expect(
        await AuthSession.parse((await single.inject({ url: '/api/auth/session' })).json()),
      ).toMatchObject({ multiUser: false, user: { id: DEFAULT_USER_ID, role: 'admin' } })
      expect((await single.inject({ url: '/api/projects' })).statusCode).toBe(200)
      expect((await single.inject({ url: '/api/auth/login' })).headers.location).toBe('/')
    } finally {
      await single.close()
    }
  })
})

describe('SSO profile', () => {
  const identity = (claims: Record<string, unknown>): OidcIdentity => ({
    issuer: OIDC.issuer,
    subject: 'sub',
    claims,
  })

  it('reads the groups from a nested claim, a single name or an object of roles', () => {
    const keycloak = { ...OIDC, groupsClaim: 'realm_access.roles' }
    expect(ssoProfile(identity({ realm_access: { roles: ['admins'] } }), keycloak).role).toBe(
      'admin',
    )
    expect(ssoProfile(identity({ groups: 'admins' }), OIDC).role).toBe('admin')
    const zitadel = { ...OIDC, groupsClaim: 'urn:zitadel:iam:org:project:roles' }
    const roles = { 'urn:zitadel:iam:org:project:roles': { devs: {} } }
    expect(ssoProfile(identity(roles), zitadel)).toMatchObject({ role: 'user', allowed: true })
  })

  it('names the user from the profile claims, else the email, else the subject', () => {
    expect(
      ssoProfile(identity({ given_name: 'Ada', family_name: 'L', email: 'ada@t' }), OIDC),
    ).toMatchObject({ login: 'ada@t', name: 'Ada L', email: 'ada@t', allowed: false })
    expect(ssoProfile(identity({}), { ...OIDC, allowedGroups: [] })).toMatchObject({
      login: 'sub',
      name: 'sub',
      allowed: true,
    })
  })

  it('keeps the redirect on the interface', () => {
    expect(safeRedirect('/p/x?tab=1')).toBe('/p/x?tab=1')
    for (const path of ['https://evil.test', '//evil.test', '/\\evil.test', '/api/auth/login']) {
      expect(safeRedirect(path)).toBe('/')
    }
  })
})

describe('auth configuration', () => {
  const base = {
    MULTI_USER: 'true',
    OIDC_ISSUER: 'https://sso.test',
    OIDC_CLIENT_ID: 'kanbrigade',
    OIDC_REDIRECT_URI: 'https://kanbrigade.test/api/auth/callback',
  }

  it('is single-user unless MULTI_USER is set', () => {
    expect(readAuthConfig({})).toEqual({ multiUser: false })
    expect(readAuthConfig({ MULTI_USER: 'false', OIDC_ISSUER: 'x' })).toEqual({ multiUser: false })
  })

  it('needs the SSO in multi-user mode, and defaults the rest', () => {
    expect(() => readAuthConfig({ MULTI_USER: '1' })).toThrow(/OIDC_ISSUER, OIDC_CLIENT_ID/)
    expect(readAuthConfig(base)).toEqual({
      multiUser: true,
      oidc: {
        issuer: base.OIDC_ISSUER,
        clientId: base.OIDC_CLIENT_ID,
        redirectUri: base.OIDC_REDIRECT_URI,
        clientSecret: '',
        tokenAuthMethod: 'none',
        scopes: 'openid profile email groups',
        groupsClaim: 'groups',
        adminGroup: 'admins',
        allowedGroups: [],
      },
    })
    expect(
      readAuthConfig({ ...base, OIDC_CLIENT_SECRET: 's', OIDC_ALLOWED_GROUPS: 'a, b' }),
    ).toMatchObject({ oidc: { tokenAuthMethod: 'client_secret_basic', allowedGroups: ['a', 'b'] } })
    expect(() => readAuthConfig({ ...base, OIDC_TOKEN_AUTH_METHOD: 'client_secret_post' })).toThrow(
      /OIDC_CLIENT_SECRET/,
    )
  })
})
