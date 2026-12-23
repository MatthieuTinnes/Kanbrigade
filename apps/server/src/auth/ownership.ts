import type { FastifyInstance, FastifyRequest } from 'fastify'
import { HttpError, notFound } from '../lib/http-error.js'
import type { ErrorCode } from '@kanbrigade/shared'

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Instance-wide route for the administrators (system page), across every user's projects. */
    admin?: boolean
  }
}

/** Where the guard finds the project of a route's resource. */
export interface Ownership {
  ownerOf(projectId: string): string | undefined
  projectOfRun(id: string): string | undefined
  projectOfQuestion(id: string): string | undefined
  projectOfConversation(id: string): string | undefined
}

type Resource = 'run' | 'question' | 'conversation'

/** Routes whose `:id` is a resource of a project, by route pattern, and its 404 message. */
const RESOURCES: [
  RegExp,
  Resource,
  Extract<ErrorCode, 'runNotFound' | 'questionNotFound' | 'conversationNotFound'>,
][] = [
  [/^\/api\/runs\/:id(\/|$)/, 'run', 'runNotFound'],
  [/^\/ws\/terminal\/:id$/, 'run', 'runNotFound'],
  [/^\/api\/questions\/:id(\/|$)/, 'question', 'questionNotFound'],
  [/^\/api\/conversations\/:id(\/|$)/, 'conversation', 'conversationNotFound'],
]

/** Routes whose parameters name what every user shares: tools, skill library, APK links. */
const INSTANCE: RegExp[] = [
  /^\/api\/harnesses\/:id(\/|$)/,
  /^\/api\/dev-tools\/:id(\/|$)/,
  /^\/api\/forge-clis\/:forge(\/|$)/,
  /^\/api\/skills\/:name(\/|$)/,
  // The push service only reaches the devices of the user making the request.
  /^\/api\/push\/devices\/:id$/,
  // Same for the webhook service.
  /^\/api\/notification-webhooks\/:id(\/|$)/,
  /^\/api\/apks\/:token\/:fileName$/,
  /^\/ws\/harnesses\/:id\/login$/,
  /^\/ws\/forges\/:forge\/login$/,
]

const SCOPED = /^\/(api|ws)(\/|$)/

const notFoundCode = (resource: Resource) => RESOURCES.find(([, kind]) => kind === resource)![2]

/**
 * Each user only reaches their own projects: a route naming another user's project, through its
 * `:projectId` (parameter or query) or through the run, question or conversation of its `:id`,
 * answers 404 as if it did not exist. Lists filter on their side (`ownedProjects`).
 *
 * Every API or WebSocket route with parameters must be classified here, or the server refuses
 * to start: a new route cannot forget the check.
 */
export function registerOwnershipGuard(app: FastifyInstance, ownership: Ownership) {
  app.addHook('onRoute', (route) => {
    const { url } = route
    if (!SCOPED.test(url) || route.config?.admin) return
    const params = [...url.matchAll(/:(\w+)/g)].map((match) => match[1])
    if (!params.length || params.includes('projectId')) return
    if (RESOURCES.some(([pattern]) => pattern.test(url))) return
    if (INSTANCE.some((pattern) => pattern.test(url))) return
    throw new Error(`${url}: classify its parameters in auth/ownership.ts (project or instance)`)
  })

  app.addHook('onRequest', async (request) => {
    const user = request.user
    const route = request.routeOptions.url
    if (!user || !route) return
    if (request.routeOptions.config.admin) {
      if (user.role !== 'admin') throw new HttpError(403, 'adminOnly')
      return
    }
    const mine = (projectId: unknown) =>
      typeof projectId !== 'string' || [undefined, user.id].includes(ownership.ownerOf(projectId))

    const params = (request.params ?? {}) as Record<string, string | undefined>
    const query = (request.query ?? {}) as Record<string, unknown>
    if (!mine(params.projectId) || !mine(query.projectId)) throw notFound('projectNotFound')

    const resource = RESOURCES.find(([pattern]) => pattern.test(route))?.[1]
    if (!resource || !params.id) return
    const projectId = {
      run: ownership.projectOfRun,
      question: ownership.projectOfQuestion,
      conversation: ownership.projectOfConversation,
    }[resource].call(ownership, params.id)
    if (projectId !== undefined && ownership.ownerOf(projectId) !== user.id) {
      throw notFound(notFoundCode(resource))
    }
  })
}

/** Ids of the projects of the request's user, for the lists. */
export function ownedProjects(
  projects: { list(owner?: string): { id: string }[] },
  request: FastifyRequest,
): Set<string> {
  return new Set(projects.list(request.user!.id).map((project) => project.id))
}
