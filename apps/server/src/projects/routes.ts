import {
  ApiError,
  CreateProjectBody,
  Project,
  ProjectSummary,
  UpdateProjectBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ProjectParams } from '../lib/route-params.js'
import type { ProjectService } from './project-service.js'

export const projectRoutes: FastifyPluginAsyncZod<{ projects: ProjectService }> = async (
  app,
  { projects },
) => {
  app.get(
    '/projects',
    { schema: { tags: ['projects'], response: { 200: z.array(ProjectSummary) } } },
    (request) => projects.summaries(request.user!.id),
  )

  app.get(
    '/projects/:projectId',
    { schema: { tags: ['projects'], params: ProjectParams, response: { 200: ProjectSummary } } },
    (request) => projects.summary(projects.get(request.params.projectId)),
  )

  app.post(
    '/projects',
    { schema: { tags: ['projects'], body: CreateProjectBody, response: { 202: Project } } },
    async (request, reply) => reply.code(202).send(projects.create(request.body, request.user!.id)),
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
  app.delete(
    '/projects/:projectId',
    {
      schema: {
        tags: ['projects'],
        params: ProjectParams,
        response: { 204: z.null(), 404: ApiError, 409: ApiError },
      },
    },
    async (request, reply) => {
      await projects.delete(request.params.projectId)
      return reply.code(204).send(null)
    },
  )
}
