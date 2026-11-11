import * as client from 'openid-client'
import type { OidcConfig } from './auth-config.js'

/** What ties the SSO's answer to the login the browser started (PKCE, state, nonce). */
export interface OidcChecks {
  state: string
  nonce: string
  codeVerifier: string
}

/** Who the SSO says logged in: the ID token's claims, completed by the userinfo endpoint. */
export interface OidcIdentity {
  issuer: string
  subject: string
  claims: Record<string, unknown>
  idToken?: string
}

/** The SSO as the authentication sees it; replaced by a fake in the tests. */
export interface OidcProvider {
  authorizationUrl(checks: OidcChecks): Promise<URL>
  /** `callbackUrl`: the redirect URI with the query string the SSO sent back. */
  exchange(callbackUrl: URL, checks: OidcChecks): Promise<OidcIdentity>
  /** Logout page of the SSO (RP-initiated logout), if it has one. */
  endSessionUrl(idToken: string | undefined, postLogoutRedirect: string): Promise<URL | undefined>
}

/** New random checks for a login. */
export function newChecks(): OidcChecks {
  return {
    state: client.randomState(),
    nonce: client.randomNonce(),
    codeVerifier: client.randomPKCECodeVerifier(),
  }
}

/**
 * Authorization code flow with PKCE against any OpenID Connect provider, through its discovery
 * document. The discovery happens at the first login, so the server starts even if the SSO is
 * down, and is retried after a failure.
 */
export class OpenIdProvider implements OidcProvider {
  #configuration?: Promise<client.Configuration>

  constructor(private readonly config: OidcConfig) {}

  #discover(): Promise<client.Configuration> {
    const { issuer, clientId, clientSecret, tokenAuthMethod } = this.config
    const authentication =
      tokenAuthMethod === 'none'
        ? client.None()
        : tokenAuthMethod === 'client_secret_post'
          ? client.ClientSecretPost(clientSecret)
          : client.ClientSecretBasic(clientSecret)
    this.#configuration ??= client
      .discovery(new URL(issuer), clientId, clientSecret || undefined, authentication, {
        // An SSO on plain HTTP (local network, development) is the operator's choice.
        execute: issuer.startsWith('http:') ? [client.allowInsecureRequests] : [],
      })
      .catch((error: unknown) => {
        this.#configuration = undefined
        throw error
      })
    return this.#configuration
  }

  async authorizationUrl(checks: OidcChecks): Promise<URL> {
    const configuration = await this.#discover()
    return client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.config.redirectUri,
      scope: this.config.scopes,
      state: checks.state,
      nonce: checks.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(checks.codeVerifier),
      code_challenge_method: 'S256',
    })
  }

  async exchange(callbackUrl: URL, checks: OidcChecks): Promise<OidcIdentity> {
    const configuration = await this.#discover()
    const tokens = await client.authorizationCodeGrant(configuration, callbackUrl, {
      pkceCodeVerifier: checks.codeVerifier,
      expectedState: checks.state,
      expectedNonce: checks.nonce,
      idTokenExpected: true,
    })
    const claims = tokens.claims()!
    // Some SSOs (Authelia among them) only put the profile and the groups in the userinfo.
    const userinfo = await client
      .fetchUserInfo(configuration, tokens.access_token, claims.sub)
      .catch(() => ({}))
    return {
      issuer: claims.iss,
      subject: claims.sub,
      claims: { ...userinfo, ...claims },
      idToken: tokens.id_token,
    }
  }

  async endSessionUrl(idToken: string | undefined, postLogoutRedirect: string) {
    const configuration = await this.#discover()
    if (!configuration.serverMetadata().end_session_endpoint) return undefined
    return client.buildEndSessionUrl(configuration, {
      post_logout_redirect_uri: postLogoutRedirect,
      ...(idToken ? { id_token_hint: idToken } : {}),
    })
  }
}
