import { UsageQuery, UsageStats } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { UsageService } from './usage-service.js'

export const usageRoutes: FastifyPluginAsyncZod<{ usage: UsageService }> = async (
  app,
  { usage },
) => {
  app.get(
    '/usage',
    {
      schema: {
        tags: ['usage'],
        description:
          'Token usage and cost of the runs and the chat, by day, project, profile, model and ticket. By default: the last 30 days, all projects.',
        querystring: UsageQuery,
        response: { 200: UsageStats },
      },
    },
    (request) => usage.stats({ ...request.query, owner: request.user!.id }),
  )
}
