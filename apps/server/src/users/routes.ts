import { ApiError, UpdateUserBody, UserSummary } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { UserService } from './user-service.js'

const Params = z.object({ id: z.string() })

/** Administration of the users: the administrators only. */
export const userRoutes: FastifyPluginAsyncZod<{ users: UserService }> = async (app, { users }) => {
  app.get(
    '/users',
    {
      config: { admin: true },
      schema: {
        tags: ['users'],
        description: 'Users (created at their first login through the SSO).',
        response: { 200: z.array(UserSummary) },
      },
    },
    () => users.list(),
  )

  app.patch(
    '/users/:id',
    {
      config: { admin: true },
      schema: {
        tags: ['users'],
        description:
          'Disables a user (login refused, sessions closed, agents stopped) or enables them again.',
        params: Params,
        body: UpdateUserBody,
        response: { 200: UserSummary, 404: ApiError, 409: ApiError },
      },
    },
    (request) => users.setDisabled(request.user!.id, request.params.id, request.body.disabled),
  )

  app.delete(
    '/users/:id',
    {
      config: { admin: true },
      schema: {
        tags: ['users'],
        description:
          'Deletes a user and everything they own: projects and their files, settings, skills, harness and forge accounts.',
        params: Params,
        response: { 204: z.null(), 404: ApiError, 409: ApiError },
      },
    },
    async (request, reply) => {
      await users.delete(request.user!.id, request.params.id)
      return reply.code(204).send(null)
    },
  )
}
