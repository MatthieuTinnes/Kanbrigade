import { ApiError, DevTool, DevToolId } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { DevToolService } from './dev-tool-service.js'

const ToolParams = z.object({ id: DevToolId })

export const devToolRoutes: FastifyPluginAsyncZod<{
  tools: DevToolService
  /** Why mise's tool versions cannot be pruned now: a run or a preview may use them. */
  miseInUse: () => string | undefined
}> = async (app, { tools, miseInUse }) => {
  app.get(
    '/dev-tools',
    {
      schema: {
        tags: ['dev-tools'],
        description:
          'Outils installés à la demande pour que les agents lancent les projets (mise : Node, Python, Java…).',
        response: { 200: z.array(DevTool) },
      },
    },
    () => tools.list(),
  )

  app.post(
    '/dev-tools/:id/install',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: { tags: ['dev-tools'], params: ToolParams, response: { 202: DevTool } },
    },
    async (request, reply) => reply.code(202).send(tools.install(request.params.id)),
  )

  app.post(
    '/dev-tools/mise/prune',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: {
        tags: ['dev-tools'],
        description:
          'Supprime les versions d’outils installées par mise qu’aucun checkout n’utilise plus.',
        response: { 200: DevTool, 409: ApiError },
      },
    },
    () => tools.pruneVersions(miseInUse()),
  )

  app.delete(
    '/dev-tools/:id',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: {
        tags: ['dev-tools'],
        params: ToolParams,
        response: { 200: DevTool, 409: ApiError },
      },
    },
    (request) => tools.uninstall(request.params.id),
  )
}
