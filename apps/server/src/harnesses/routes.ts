import {
  ACTIVE_RUN_STATUSES,
  AgentModels,
  ApiError,
  Harness,
  HarnessCheck,
  HarnessId,
  LoginSession,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { ChatService } from '../chat/chat-service.js'
import type { ProjectService } from '../projects/project-service.js'
import type { RunService } from '../runs/run-service.js'
import type { HarnessService } from './harness-service.js'

const HarnessParams = z.object({ id: HarnessId })

export const harnessRoutes: FastifyPluginAsyncZod<{
  harnesses: HarnessService
  projects: ProjectService
  runs: Pick<RunService, 'list'>
  chat: Pick<ChatService, 'usesHarness'>
}> = async (app, { harnesses, projects, runs, chat }) => {
  /** Why the harness cannot be removed: its folder holds the processes of the running agents. */
  function inUse(id: HarnessId): string | undefined {
    const active = runs.list({ status: ACTIVE_RUN_STATUSES, limit: 10_000 })
    if (active.some((run) => run.agent === id)) return 'Un run en cours utilise ce harnais'
    if (chat.usesHarness(id)) return 'Une conversation en cours utilise ce harnais'
    if (projects.list().some((p) => Object.values(p.defaultAgents).includes(id))) {
      return 'Un projet utilise encore ce harnais pour une étape'
    }
    return undefined
  }

  app.get(
    '/harnesses',
    { schema: { tags: ['harnesses'], response: { 200: z.array(Harness) } } },
    () => harnesses.list(),
  )

  app.get(
    '/harnesses/models',
    { schema: { tags: ['harnesses'], response: { 200: AgentModels } } },
    (request) => harnesses.models(request.user!.id),
  )

  app.post(
    '/harnesses/:id/install',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: { tags: ['harnesses'], params: HarnessParams, response: { 202: Harness } },
    },
    async (request, reply) => reply.code(202).send(harnesses.install(request.params.id)),
  )

  app.delete(
    '/harnesses/:id',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: {
        tags: ['harnesses'],
        params: HarnessParams,
        response: { 200: Harness, 409: ApiError },
      },
    },
    (request) => harnesses.uninstall(request.params.id, inUse(request.params.id)),
  )

  app.get(
    '/harnesses/:id/check',
    {
      schema: {
        tags: ['harnesses'],
        params: HarnessParams,
        querystring: z.object({ force: z.stringbool().optional() }),
        response: { 200: HarnessCheck },
      },
    },
    (request) => harnesses.check(request.params.id, request.user!.id, request.query.force),
  )

  /** Opens the provider login in tmux; the terminal is `/ws/harnesses/:id/login`. */
  app.post(
    '/harnesses/:id/login',
    {
      schema: {
        tags: ['harnesses'],
        params: HarnessParams,
        response: { 200: LoginSession },
      },
    },
    async (request) => ({
      session: await harnesses.startLogin(request.params.id, request.user!.id),
    }),
  )
}
