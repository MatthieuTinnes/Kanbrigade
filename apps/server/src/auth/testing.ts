import { join, resolve } from 'node:path'
import { config, type Config } from '../config.js'
import type { OidcConfig } from './auth-config.js'
import type { OidcIdentity, OidcProvider } from './oidc.js'

/** Test helpers: an SSO that logs in the user named by the authorization code. */

export const OIDC: OidcConfig = {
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
export const IDENTITIES: Record<string, OidcIdentity> = {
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
  carol: {
    issuer: OIDC.issuer,
    subject: 'sub-carol',
    claims: { preferred_username: 'carol', groups: ['devs'] },
  },
}

/** Callback URLs the fake SSO was handed. */
export const exchanged: URL[] = []

export const fakeSso: OidcProvider = {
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

export function testConfig(dataDir: string, auth: Config['auth']): Config {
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

/** Logs in through the fake SSO as the user of `code`: the `Cookie` header of the session. */
export async function loginAs(
  app: {
    inject: (options: { url: string; headers?: Record<string, string> }) => Promise<InjectResponse>
  },
  code: string,
): Promise<string> {
  const start = await app.inject({ url: '/api/auth/login' })
  const state = new URL(start.headers.location as string).searchParams.get('state')
  const login = start.cookies.find((c) => c.name === 'kanbrigade_login')!
  const back = await app.inject({
    url: `/api/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: `kanbrigade_login=${login.value}` },
  })
  const session = back.cookies.find((c) => c.name === 'kanbrigade_session')
  if (!session?.value) throw new Error(`login of ${code} failed: ${back.headers.location}`)
  return `kanbrigade_session=${session.value}`
}

interface InjectResponse {
  headers: Record<string, unknown>
  cookies: { name: string; value: string }[]
}
