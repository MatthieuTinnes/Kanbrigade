import { AgentModels, Harness, HarnessCheck, HarnessId } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { ProjectService } from '../projects/project-service.js'
import type { HarnessService } from './harness-service.js'

const HarnessParams = z.object({ id: HarnessId })

export const harnessRoutes: FastifyPluginAsyncZod<{
  harnesses: HarnessService
  projects: ProjectService
}> = async (app, { harnesses, projects }) => {
  app.get(
    '/harnesses',
    { schema: { tags: ['harnesses'], response: { 200: z.array(Harness) } } },
    () => harnesses.list(),
  )

  app.get(
    '/harnesses/models',
    { schema: { tags: ['harnesses'], response: { 200: AgentModels } } },
    () => harnesses.models(),
  )

  app.post(
    '/harnesses/:id/install',
    { schema: { tags: ['harnesses'], params: HarnessParams, response: { 202: Harness } } },
    async (request, reply) => reply.code(202).send(harnesses.install(request.params.id)),
  )

  app.delete(
    '/harnesses/:id',
    { schema: { tags: ['harnesses'], params: HarnessParams, response: { 200: Harness } } },
    (request) => {
      const { id } = request.params
      const inUse = projects.list().some((p) => Object.values(p.defaultAgents).includes(id))
      return harnesses.uninstall(id, inUse)
    },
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
    (request) => harnesses.check(request.params.id, request.query.force),
  )

  /** Ouvre la connexion au fournisseur dans tmux ; le terminal est `/ws/harnesses/:id/login`. */
  app.post(
    '/harnesses/:id/login',
    {
      schema: {
        tags: ['harnesses'],
        params: HarnessParams,
        response: { 200: z.object({ session: z.string() }) },
      },
    },
    async (request) => ({ session: await harnesses.startLogin(request.params.id) }),
  )
}
