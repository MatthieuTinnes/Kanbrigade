import { CreateProjectBody, Project, ProjectSummary, UpdateProjectBody } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { ProjectService } from './project-service.js'

export const ProjectParams = z.object({ projectId: z.string() })

export const projectRoutes: FastifyPluginAsyncZod<{ projects: ProjectService }> = async (
  app,
  { projects },
) => {
  app.get(
    '/projects',
    { schema: { tags: ['projects'], response: { 200: z.array(ProjectSummary) } } },
    () => projects.summaries(),
  )

  app.get(
    '/projects/:projectId',
    { schema: { tags: ['projects'], params: ProjectParams, response: { 200: ProjectSummary } } },
    (request) => projects.summary(projects.get(request.params.projectId)),
  )

  app.post(
    '/projects',
    { schema: { tags: ['projects'], body: CreateProjectBody, response: { 202: Project } } },
    async (request, reply) => reply.code(202).send(projects.create(request.body)),
  )

  app.patch(
    '/projects/:projectId',
    {
      schema: {
        tags: ['projects'],
        params: ProjectParams,
        body: UpdateProjectBody,
        response: { 200: Project },
      },
    },
    (request) => projects.update(request.params.projectId, request.body),
  )
}
