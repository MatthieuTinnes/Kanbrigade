import type { FastifyInstance } from 'fastify'
import type { IncomingHttpHeaders } from 'node:http'
import { isIP } from 'node:net'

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

/** Host name of a `Host` header (`[::1]:3000` → `::1`), undefined if it is not one. */
export function hostName(host: string | undefined): string | undefined {
  if (!host) return undefined
  try {
    const { hostname } = new URL(`http://${host}`)
    return hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase() || undefined
  } catch {
    return undefined
  }
}

/** Host names any instance answers to: loopback names and IP addresses (no DNS involved). */
function isLocalName(name: string) {
  return name === 'localhost' || name.endsWith('.localhost') || isIP(name) !== 0
}

/**
 * Single-user mode, against DNS rebinding: a site whose name the attacker points at Kanbrigade's
 * address is the same origin as Kanbrigade for the browser, which then lets its pages read the
 * API and open the WebSockets without any login to stop them. Only the names Kanbrigade is meant
 * to be reached at are answered: `localhost`, the IP addresses, the public address of the
 * settings and `ALLOWED_HOSTS`. `Host` is what counts, not `X-Forwarded-Host`, which such a page
 * may set. In multi-user mode the session cookie, bound to the real name, already stops it.
 */
export function registerHostGuard(
  app: FastifyInstance,
  options: { allowedHosts: string[]; publicUrl: () => string },
) {
  if (options.allowedHosts.includes('*')) return
  const allowed = new Set(options.allowedHosts)
  app.addHook('onRequest', async (request, reply) => {
    const name = hostName(first(request.headers.host))
    if (name && (isLocalName(name) || allowed.has(name))) return
    const publicUrl = options.publicUrl()
    if (name && URL.canParse(publicUrl) && hostName(new URL(publicUrl).host) === name) return
    request.log.warn({ host: request.headers.host, url: request.url }, 'unknown host refused')
    return reply.code(403).send({
      error: `Unknown host ${name ?? ''}: add it to ALLOWED_HOSTS or set it as the public address`,
    })
  })
}

/**
 * Content-Security-Policy of the interface, a second wall behind DOMPurify against XSS: only the
 * site's own scripts (no inline script, no `eval`), and requests and WebSockets to the site only.
 * Inline styles stay allowed: Vue's static templates and xterm.js write some. Images may come
 * from anywhere over https (a ticket's Markdown links them), `data:` (QR codes) and `blob:` (the
 * previews of files attached before their ticket exists).
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

/**
 * Headers of every response: the Content-Security-Policy, no framing of the interface
 * (clickjacking), no type sniffing, and no address of a Kanbrigade page sent to the sites its
 * links open.
 */
export function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook('onSend', async (_request, reply) => {
    reply.header('content-security-policy', CONTENT_SECURITY_POLICY)
    reply.header('x-content-type-options', 'nosniff')
    reply.header('x-frame-options', 'DENY')
    reply.header('referrer-policy', 'same-origin')
  })
}
