import { AuthSession, LogoutResult, type User } from '@kanbrigade/shared'
import type { FastifyInstance } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { AuthFailure, type AuthService } from './auth-service.js'
import { errorBody } from '../lib/http-error.js'

declare module 'fastify' {
  interface FastifyRequest {
    /** User making the request; null if not logged in (multi-user mode only). */
    user: User | null
  }
  interface FastifyContextConfig {
    /** Reachable without a session: health, login, APK links of the QR codes. */
    public?: boolean
  }
}

/** Routes behind the authentication: the API and the WebSockets. */
const PROTECTED = /^\/(api|ws)(\/|$)/

/**
 * Every request gets its user. In multi-user mode, the API and WebSocket routes answer 401
 * without a session, unless flagged `public`. The check reads the matched route's pattern, not
 * the raw URL, so that no spelling of a path slips through. The rest stays reachable: the
 * interface's files (it shows the login screen) and the MCP servers, authenticated by their
 * per-run or per-conversation token.
 */
export function registerAuthGuard(app: FastifyInstance, auth: AuthService) {
  app.decorateRequest('user', null)
  app.addHook('onRequest', async (request, reply) => {
    request.user = auth.authenticate(request.headers.cookie)
    if (request.user) return
    const route = request.routeOptions.url
    if (!route || !PROTECTED.test(route) || request.routeOptions.config.public) return
    return reply.code(401).send(errorBody('authRequired'))
  })
}

export const authRoutes: FastifyPluginAsyncZod<{ auth: AuthService }> = async (app, { auth }) => {
  const toInterface = (error: AuthFailure['code']) => `/?authError=${error}`

  app.get(
    '/auth/session',
    {
      config: { public: true },
      schema: {
        tags: ['auth'],
        description: 'Mode (single or multi-user) and user of the session; null: log in first.',
        response: { 200: AuthSession },
      },
    },
    (request) => ({ multiUser: auth.multiUser, user: request.user }),
  )

  app.get(
    '/auth/login',
    {
      config: { public: true },
      schema: {
        tags: ['auth'],
        description: 'Redirects to the SSO; back to `redirect` (a path) once logged in.',
        querystring: z.object({ redirect: z.string().optional() }),
      },
    },
    async (request, reply) => {
      if (!auth.multiUser) return reply.redirect('/')
      try {
        const { url, cookie } = await auth.startLogin(request.query.redirect)
        return reply.header('set-cookie', cookie).redirect(url)
      } catch (error) {
        request.log.error({ err: error }, 'SSO unreachable')
        return reply.redirect(toInterface('failed'))
      }
    },
  )

  app.get(
    '/auth/callback',
    {
      config: { public: true },
      schema: { tags: ['auth'], description: 'Where the SSO sends the browser back.' },
    },
    async (request, reply) => {
      if (!auth.multiUser) return reply.redirect('/')
      const search = request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : ''
      try {
        const { redirect, cookies } = await auth.finishLogin(search, request.headers.cookie)
        return reply.header('set-cookie', cookies).redirect(redirect)
      } catch (error) {
        if (!(error instanceof AuthFailure)) throw error
        request.log.warn({ code: error.code }, `SSO login failed: ${error.message}`)
        return reply.redirect(toInterface(error.code))
      }
    },
  )

  app.post(
    '/auth/logout',
    {
      config: { public: true },
      schema: {
        tags: ['auth'],
        description: 'Closes the session; `redirect`: where the browser goes next.',
        response: { 200: LogoutResult },
      },
    },
    async (request, reply) => {
      const { redirect, cookie } = await auth.logout(request.headers.cookie)
      reply.header('set-cookie', cookie)
      return { redirect }
    },
  )
}
