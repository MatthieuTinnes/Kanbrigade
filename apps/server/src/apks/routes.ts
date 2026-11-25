import { DevApk } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ownedProjects } from '../auth/ownership.js'
import type { ProjectService } from '../projects/project-service.js'
import type { DevApkService } from './dev-apk-service.js'

export const devApkRoutes: FastifyPluginAsyncZod<{
  devApks: DevApkService
  projects: ProjectService
}> = async (app, { devApks, projects }) => {
  app.get(
    '/dev-apks',
    {
      schema: {
        tags: ['apks'],
        description:
          'APKs the dev agent built in the tickets’ worktrees (Android projects), ' +
          'downloadable like the CI ones.',
        querystring: z.object({ projectId: z.string().optional() }),
        response: { 200: z.array(DevApk) },
      },
    },
    (request) => {
      const mine = ownedProjects(projects, request)
      return devApks.list(request.query.projectId).filter((apk) => mine.has(apk.projectId))
    },
  )
}
