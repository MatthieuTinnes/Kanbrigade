import { DevApk } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { DevApkService } from './dev-apk-service.js'

export const devApkRoutes: FastifyPluginAsyncZod<{ devApks: DevApkService }> = async (
  app,
  { devApks },
) => {
  app.get(
    '/dev-apks',
    {
      schema: {
        tags: ['apks'],
        description:
          'APK construits par l’agent dev dans le worktree des tickets (projets Android), ' +
          'téléchargeables comme ceux de la CI.',
        querystring: z.object({ projectId: z.string().optional() }),
        response: { 200: z.array(DevApk) },
      },
    },
    (request) => devApks.list(request.query.projectId),
  )
}
