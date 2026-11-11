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
        description: 'Utilisateurs (créés à leur première connexion par le SSO).',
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
          'Désactive un utilisateur (connexion refusée, sessions fermées, agents arrêtés) ou le réactive.',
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
          'Supprime un utilisateur et tout ce qui lui appartient : projets et leurs fichiers, réglages, skills, comptes des harnais et des forges.',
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
