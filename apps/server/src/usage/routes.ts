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
          'Consommation de tokens et coût des runs et du chat, par jour, projet, profil, modèle et ticket. Par défaut : les 30 derniers jours, tous projets.',
        querystring: UsageQuery,
        response: { 200: UsageStats },
      },
    },
    (request) => usage.stats({ ...request.query, owner: request.user!.id }),
  )
}
