/** OpenID Connect client: any standard SSO (Authelia, Authentik, Keycloak, Zitadel, Google…). */
export interface OidcConfig {
  /** Issuer URL; its `/.well-known/openid-configuration` describes the SSO. */
  issuer: string
  clientId: string
  /** Empty: public client (PKCE only). */
  clientSecret: string
  /** How the client authenticates at the token endpoint. */
  tokenAuthMethod: 'client_secret_basic' | 'client_secret_post' | 'none'
  /** Address of `/api/auth/callback` as the browser sees it, registered in the SSO. */
  redirectUri: string
  scopes: string
  /** Claim holding the groups, a dotted path for nested ones (`realm_access.roles`). */
  groupsClaim: string
  /** Members of this group are admins. */
  adminGroup: string
  /** If not empty, only the members of these groups (and the admins) may log in. */
  allowedGroups: string[]
}

export type AuthConfig = { multiUser: false } | { multiUser: true; oidc: OidcConfig }

const TOKEN_AUTH_METHODS = ['client_secret_basic', 'client_secret_post', 'none'] as const

const truthy = (value: string | undefined) => /^(1|true|yes|on)$/i.test(value?.trim() ?? '')

/**
 * Authentication from the environment. `MULTI_USER` unset: a single implicit user, no login.
 * Set: every request needs a session opened through the OIDC SSO, which must then be configured.
 */
export function readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  if (!truthy(env.MULTI_USER)) return { multiUser: false }

  const missing = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_REDIRECT_URI'].filter(
    (name) => !env[name]?.trim(),
  )
  if (missing.length) {
    throw new Error(
      `MULTI_USER is set: ${missing.join(', ')} must be set too (see docs/authentication.md)`,
    )
  }
  const clientSecret = env.OIDC_CLIENT_SECRET?.trim() ?? ''
  const method =
    env.OIDC_TOKEN_AUTH_METHOD?.trim() || (clientSecret ? 'client_secret_basic' : 'none')
  if (!(TOKEN_AUTH_METHODS as readonly string[]).includes(method)) {
    throw new Error(`OIDC_TOKEN_AUTH_METHOD must be one of ${TOKEN_AUTH_METHODS.join(', ')}`)
  }
  if (method !== 'none' && !clientSecret) {
    throw new Error(`OIDC_TOKEN_AUTH_METHOD=${method} needs OIDC_CLIENT_SECRET`)
  }
  const redirectUri = env.OIDC_REDIRECT_URI!.trim()
  if (!URL.canParse(redirectUri)) throw new Error('OIDC_REDIRECT_URI must be an absolute URL')
  const issuer = env.OIDC_ISSUER!.trim()
  if (!URL.canParse(issuer)) throw new Error('OIDC_ISSUER must be an absolute URL')

  return {
    multiUser: true,
    oidc: {
      issuer,
      clientId: env.OIDC_CLIENT_ID!.trim(),
      clientSecret,
      tokenAuthMethod: method as OidcConfig['tokenAuthMethod'],
      redirectUri,
      scopes: env.OIDC_SCOPES?.trim() || 'openid profile email groups',
      groupsClaim: env.OIDC_GROUPS_CLAIM?.trim() || 'groups',
      adminGroup: env.OIDC_ADMIN_GROUP?.trim() || 'admins',
      allowedGroups: (env.OIDC_ALLOWED_GROUPS ?? '')
        .split(',')
        .map((group) => group.trim())
        .filter(Boolean),
    },
  }
}
