import { CleanupResult, StorageScan, SystemReport } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { ProjectParams } from '../lib/route-params.js'
import type { SystemService } from './system-service.js'

export const systemRoutes: FastifyPluginAsyncZod<{ system: SystemService }> = async (
  app,
  { system },
) => {
  app.get(
    '/system',
    {
      // Every user's projects and the instance's disk: the administrators only.
      config: { admin: true },
      schema: {
        tags: ['system'],
        description:
          'État de la plateforme : volumes, dernier relevé du stockage, outils installés, activité et informations techniques.',
        response: { 200: SystemReport },
      },
    },
    () => system.report(),
  )

  app.post(
    '/system/scan',
    {
      // Every user's projects and the instance's disk: the administrators only.
      config: { admin: true },
      schema: {
        tags: ['system'],
        description: 'Mesure à nouveau la place occupée sur le disque (plusieurs secondes).',
        response: { 200: StorageScan },
      },
    },
    () => system.scan(),
  )

  app.post(
    '/system/projects/:projectId/cleanup',
    {
      // Every user's projects and the instance's disk: the administrators only.
      config: { admin: true },
      schema: {
        tags: ['system'],
        description:
          'Supprime tout de suite les worktrees des tickets terminés (modifications non commitées comprises) et les worktrees orphelins du projet.',
        params: ProjectParams,
        response: { 200: CleanupResult },
      },
    },
    async (request) => ({ removed: await system.clean(request.params.projectId) }),
  )
}
