import {
  ApiError,
  CreateProjectBody,
  isRemoteRepoUrl,
  Project,
  ProjectSummary,
  UpdateProjectBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { HttpError } from '../lib/http-error.js'
import { ProjectParams } from '../lib/route-params.js'
import { maskProject, type ProjectService } from './project-service.js'

export const projectRoutes: FastifyPluginAsyncZod<{
  projects: ProjectService
  /**
   * Multi-user mode: a project clones a remote repository only. A path of the server would let
   * a user clone the repository or the worktree of another user.
   */
  remoteReposOnly: boolean
}> = async (app, { projects, remoteReposOnly }) => {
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
    async (request, reply) => {
      if (remoteReposOnly && !isRemoteRepoUrl(request.body.repoUrl)) {
        throw new HttpError(400, 'Le dépôt doit être une URL distante (https:// ou SSH)')
      }
      return reply.code(202).send(maskProject(projects.create(request.body, request.user!.id)))
    },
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
    async (request) => maskProject(await projects.update(request.params.projectId, request.body)),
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
