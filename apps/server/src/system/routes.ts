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
          'State of the platform: volumes, last storage scan, installed tools, activity and technical details.',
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
        description: 'Measures the disk space used again (several seconds).',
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
          'Removes right away the worktrees of the done tickets (uncommitted changes included) and the orphan worktrees of the project.',
        params: ProjectParams,
        response: { 200: CleanupResult },
      },
    },
    async (request) => ({ removed: await system.clean(request.params.projectId) }),
  )
}
