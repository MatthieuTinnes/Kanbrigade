import type { FastifyInstance } from 'fastify'
import type { IncomingHttpHeaders } from 'node:http'

/** Routes whose cross-site use would act for the user: the API and the WebSockets. */
const GUARDED = /^\/(api|ws)(\/|\?|$)/
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value)?.split(',')[0]?.trim().toLowerCase()

/**
 * Whether a browser request comes from Kanbrigade's own pages: its `Origin` names the host the
 * request is addressed to (`Host`, or `X-Forwarded-Host` behind a reverse proxy). No `Origin`:
 * not a cross-site request from a browser (curl, the agents, a same-origin GET).
 */
export function isSameOrigin(headers: IncomingHttpHeaders): boolean {
  const origin = first(headers.origin)
  if (origin === undefined) return true
  let host: string
  try {
    host = new URL(origin).host
  } catch {
    // `null` (sandboxed frame, local file) or garbage.
    return false
  }
  return [first(headers.host), first(headers['x-forwarded-host'])].includes(host)
}

/**
 * Refuses the cross-site requests that would act for the user: a WebSocket opened from another
 * site (browsers do not apply the same-origin policy to them: in single-user mode, any page
 * could otherwise follow the events or type in an agent's terminal), and the requests that
 * change something (CSRF). Reading stays protected by the browsers' same-origin policy.
 */
export function registerOriginGuard(app: FastifyInstance) {
  app.addHook('onRequest', async (request, reply) => {
    if (!GUARDED.test(request.url)) return
    const websocket = request.headers.upgrade?.toLowerCase() === 'websocket'
    if (!websocket && SAFE_METHODS.has(request.method)) return
    if (isSameOrigin(request.headers)) return
    request.log.warn(
      { origin: request.headers.origin, url: request.url },
      'cross-site request refused',
    )
    return reply.code(403).send({ error: 'Cross-site request refused' })
  })
}

/**
 * Headers of every response: no framing of the interface (clickjacking), no type sniffing, and
 * no address of a Kanbrigade page sent to the sites its links open.
 */
export function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('x-frame-options', 'DENY')
    reply.header('referrer-policy', 'same-origin')
  })
}
