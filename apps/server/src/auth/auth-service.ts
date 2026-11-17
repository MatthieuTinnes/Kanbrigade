import { createHash } from 'node:crypto'
import { DEFAULT_USER_ID, type AuthError, type User } from '@kanbrigade/shared'
import { and, eq, gt, isNull, lt, lte, or } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import { sessions, users } from '../db/schema.js'
import { secretToken, shortId } from '../lib/ids.js'
import type { AuthConfig, OidcConfig } from './auth-config.js'
import { readCookie, serializeCookie } from './cookies.js'
import { newChecks, type OidcChecks, type OidcIdentity, type OidcProvider } from './oidc.js'

export const SESSION_COOKIE = 'kanbrigade_session'
/** State of a login in progress: ties the SSO's answer to the browser that started it. */
export const LOGIN_COOKIE = 'kanbrigade_login'

/** A session lasts a week; logging in again is a redirect as long as the SSO's session lives. */
const SESSION_TTL_MS = 7 * 24 * 3600_000
/** Time to log in at the SSO. */
const LOGIN_TTL_MS = 10 * 60_000
/** Logins in progress kept at most, against a flood of `/api/auth/login`. */
const MAX_PENDING = 1000

/** Login refused or failed: the interface explains it from the code. */
export class AuthFailure extends Error {
  constructor(
    readonly code: AuthError,
    message: string,
  ) {
    super(message)
  }
}

interface PendingLogin extends OidcChecks {
  redirect: string
  expiresAt: number
}

/** What the SSO says about a user, mapped onto Kanbrigade's. */
export interface SsoProfile {
  login: string
  name: string
  email: string
  groups: string[]
  role: User['role']
  /** Member of one of `OIDC_ALLOWED_GROUPS`, or none is required. */
  allowed: boolean
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Value of a claim: a plain key first (Zitadel's `urn:zitadel:iam:org:project:roles`), else a
 * dotted path (Keycloak's `realm_access.roles`).
 */
function claim(claims: Record<string, unknown>, path: string): unknown {
  if (path in claims) return claims[path]
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined,
      claims,
    )
}

/** Groups as a list of names, from an array, a single name or an object keyed by name. */
function groupNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((group) => typeof group === 'string')
  if (typeof value === 'string') return value ? [value] : []
  if (value && typeof value === 'object') return Object.keys(value)
  return []
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

export function ssoProfile(identity: OidcIdentity, config: OidcConfig): SsoProfile {
  const { claims } = identity
  const email = text(claims.email)
  const login = text(claims.preferred_username) || email || identity.subject
  const fullName = [text(claims.given_name), text(claims.family_name)].filter(Boolean).join(' ')
  const groups = groupNames(claim(claims, config.groupsClaim))
  const role = groups.includes(config.adminGroup) ? 'admin' : 'user'
  return {
    login,
    name: text(claims.name) || fullName || login,
    email,
    groups,
    role,
    allowed:
      role === 'admin' ||
      !config.allowedGroups.length ||
      config.allowedGroups.some((group) => groups.includes(group)),
  }
}

/** Path of the interface to go back to after the login: never another site. */
export function safeRedirect(path: string | undefined): string {
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '/'
  if (/^\/api\/auth(\/|$)/.test(path)) return '/'
  return path
}

/** Minimum delay between two writes of a user's `lastSeenAt`. */
const LAST_SEEN_INTERVAL_MS = 5 * 60 * 1000

const toUser = (row: typeof users.$inferSelect): User => ({
  id: row.id,
  login: row.login,
  name: row.name,
  email: row.email,
  role: row.role,
  createdAt: row.createdAt,
  lastLoginAt: row.lastLoginAt,
  lastSeenAt: row.lastSeenAt,
})

/**
 * Who makes each request. Single-user mode (`MULTI_USER` unset): always the `default` user.
 * Multi-user mode: the user of the session cookie, opened by a login through the OIDC SSO
 * (authorization code with PKCE); users are created at their first login and their role
 * follows the SSO's admin group at each login.
 */
export class AuthService {
  readonly #pending = new Map<string, PendingLogin>()
  #defaultUser?: User

  constructor(
    private readonly db: Db,
    private readonly config: AuthConfig,
    private readonly provider: OidcProvider | undefined,
    private readonly log: FastifyBaseLogger,
  ) {
    if (config.multiUser && !provider) throw new Error('the multi-user mode needs an OIDC provider')
    this.pruneSessions()
  }

  get multiUser(): boolean {
    return this.config.multiUser
  }

  get #oidc(): OidcConfig {
    if (!this.config.multiUser) throw new Error('no SSO in single-user mode')
    return this.config.oidc
  }

  /** Cookies are `Secure` when the interface is served over HTTPS. */
  get #secure(): boolean {
    return this.config.multiUser && this.config.oidc.redirectUri.startsWith('https:')
  }

  /** User of a request, from its `Cookie` header; null if a login is needed. */
  authenticate(cookieHeader: string | undefined): User | null {
    if (!this.config.multiUser) return this.#default()
    const token = readCookie(cookieHeader, SESSION_COOKIE)
    if (!token) return null
    const row = this.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.id, hash(token)),
          gt(sessions.expiresAt, new Date().toISOString()),
          eq(users.disabled, false),
        ),
      )
      .get()
    if (!row) return null
    this.#touch(row.user)
    return toUser(row.user)
  }

  /** Records the user's activity, at most once per `LAST_SEEN_INTERVAL_MS`. */
  #touch(row: typeof users.$inferSelect): void {
    const now = Date.now()
    const stale = new Date(now - LAST_SEEN_INTERVAL_MS).toISOString()
    if (row.lastSeenAt && row.lastSeenAt >= stale) return
    const seenAt = new Date(now).toISOString()
    this.db
      .update(users)
      .set({ lastSeenAt: seenAt })
      .where(and(eq(users.id, row.id), or(isNull(users.lastSeenAt), lt(users.lastSeenAt, stale))))
      .run()
    row.lastSeenAt = seenAt
  }

  #default(): User {
    this.#defaultUser ??= toUser(
      this.db.select().from(users).where(eq(users.id, DEFAULT_USER_ID)).get()!,
    )
    return this.#defaultUser
  }

  /** Starts a login: the SSO's authorization URL, and the cookie that holds its state. */
  async startLogin(redirect: string | undefined): Promise<{ url: string; cookie: string }> {
    const now = Date.now()
    for (const [state, login] of this.#pending) {
      if (login.expiresAt <= now) this.#pending.delete(state)
    }
    if (this.#pending.size >= MAX_PENDING) {
      this.#pending.delete(this.#pending.keys().next().value!)
    }
    const checks = newChecks()
    const url = await this.provider!.authorizationUrl(checks)
    this.#pending.set(checks.state, {
      ...checks,
      redirect: safeRedirect(redirect),
      expiresAt: now + LOGIN_TTL_MS,
    })
    return {
      url: url.href,
      cookie: serializeCookie(LOGIN_COOKIE, checks.state, {
        path: '/api/auth',
        maxAge: LOGIN_TTL_MS / 1000,
        secure: this.#secure,
      }),
    }
  }

  /**
   * Ends a login with the SSO's answer (`search`: the callback's query string): the user is
   * created or updated and gets a session. Throws an `AuthFailure`.
   */
  async finishLogin(
    search: string,
    cookieHeader: string | undefined,
  ): Promise<{ redirect: string; cookies: string[]; user: User }> {
    const params = new URLSearchParams(search)
    const state = params.get('state') ?? ''
    const cookieState = readCookie(cookieHeader, LOGIN_COOKIE)
    const pending = this.#pending.get(state)
    if (params.has('error')) {
      if (pending) this.#pending.delete(state)
      const reason = params.get('error_description') ?? params.get('error')
      throw new AuthFailure('denied', `the SSO refused the login: ${reason}`)
    }
    if (!pending || cookieState !== state || pending.expiresAt <= Date.now()) {
      throw new AuthFailure('expired', 'unknown or expired login state')
    }
    this.#pending.delete(state)

    const callbackUrl = new URL(this.#oidc.redirectUri)
    callbackUrl.search = search
    let identity: OidcIdentity
    try {
      identity = await this.provider!.exchange(callbackUrl, pending)
    } catch (error) {
      throw new AuthFailure('failed', `code exchange failed: ${(error as Error).message}`)
    }
    const profile = ssoProfile(identity, this.#oidc)
    if (!profile.allowed) {
      throw new AuthFailure('forbidden', `${profile.login} is in none of OIDC_ALLOWED_GROUPS`)
    }

    const user = this.#upsertUser(identity, profile)
    if (
      this.db.select({ disabled: users.disabled }).from(users).where(eq(users.id, user.id)).get()
        ?.disabled
    ) {
      throw new AuthFailure('disabled', `${profile.login} is disabled`)
    }
    const token = secretToken()
    this.db
      .insert(sessions)
      .values({
        id: hash(token),
        userId: user.id,
        idToken: identity.idToken ?? null,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      })
      .run()
    this.pruneSessions()
    this.log.info({ user: user.login, role: user.role }, 'user logged in')
    return {
      redirect: pending.redirect,
      user,
      cookies: [
        serializeCookie(SESSION_COOKIE, token, {
          path: '/',
          maxAge: SESSION_TTL_MS / 1000,
          secure: this.#secure,
        }),
        this.#clear(LOGIN_COOKIE, '/api/auth'),
      ],
    }
  }

  #upsertUser(identity: OidcIdentity, profile: SsoProfile): User {
    const now = new Date().toISOString()
    const fields = {
      login: profile.login,
      name: profile.name,
      email: profile.email,
      role: profile.role,
      lastLoginAt: now,
      lastSeenAt: now,
    }
    const identityOf = { issuer: identity.issuer, subject: identity.subject }
    const known = this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.issuer, identity.issuer), eq(users.subject, identity.subject)))
      .get()
    // The first admin to log in takes over the implicit user of the single-user mode: the
    // projects created before the multi-user mode are theirs.
    if (!known && profile.role === 'admin') {
      const adopted = this.db
        .update(users)
        .set({ ...identityOf, ...fields })
        .where(and(eq(users.id, DEFAULT_USER_ID), eq(users.issuer, '')))
        .returning()
        .get()
      if (adopted) {
        this.log.info({ user: profile.login }, 'single-user data adopted')
        this.#defaultUser = undefined
        return toUser(adopted)
      }
    }
    const row = this.db
      .insert(users)
      .values({ id: shortId(), ...identityOf, ...fields })
      .onConflictDoUpdate({ target: [users.issuer, users.subject], set: fields })
      .returning()
      .get()
    return toUser(row)
  }

  /**
   * Closes the request's session. `redirect`: the SSO's logout page if it has one (back to the
   * interface afterwards), else the interface.
   */
  async logout(cookieHeader: string | undefined): Promise<{ redirect: string; cookie: string }> {
    const cookie = this.#clear(SESSION_COOKIE, '/')
    if (!this.config.multiUser) return { redirect: '/', cookie }
    const token = readCookie(cookieHeader, SESSION_COOKIE)
    const session = token
      ? this.db
          .delete(sessions)
          .where(eq(sessions.id, hash(token)))
          .returning()
          .get()
      : undefined
    const home = new URL('/', this.#oidc.redirectUri).href
    const endSession = await this.provider!.endSessionUrl(
      session?.idToken ?? undefined,
      home,
    ).catch((error: unknown) => {
      this.log.warn({ err: error }, 'SSO logout page unavailable')
      return undefined
    })
    return { redirect: endSession?.href ?? '/?loggedOut=1', cookie }
  }

  #clear(name: string, path: string): string {
    return serializeCookie(name, '', { path, maxAge: 0, secure: this.#secure })
  }

  /** Removes the expired sessions. */
  pruneSessions() {
    this.db.delete(sessions).where(lte(sessions.expiresAt, new Date().toISOString())).run()
  }
}
