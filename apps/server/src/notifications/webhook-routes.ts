import { ApiError, NotificationWebhook, NotificationWebhookBody } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { SettingsService } from '../settings/settings-service.js'
import { webhookTestMessage } from './messages.js'
import type { WebhookService } from './webhook-service.js'

const Params = z.object({ id: z.string() })

export const webhookRoutes: FastifyPluginAsyncZod<{
  webhooks: WebhookService
  settings: SettingsService
}> = async (app, { webhooks, settings }) => {
  app.get(
    '/notification-webhooks',
    {
      schema: {
        tags: ['notifications'],
        description: 'Webhooks (Gotify, ntfy, Slack… or custom) of the user, their secrets masked.',
        response: { 200: z.array(NotificationWebhook) },
      },
    },
    (request) => webhooks.list(request.user!.id),
  )

  app.post(
    '/notification-webhooks',
    {
      schema: {
        tags: ['notifications'],
        description: 'Adds a webhook that receives the user’s notifications.',
        body: NotificationWebhookBody,
        response: { 201: NotificationWebhook, 400: ApiError },
      },
    },
    async (request, reply) => reply.code(201).send(webhooks.create(request.user!.id, request.body)),
  )

  app.put(
    '/notification-webhooks/:id',
    {
      schema: {
        tags: ['notifications'],
        description: 'Changes a webhook; the secrets sent back masked are kept.',
        params: Params,
        body: NotificationWebhookBody,
        response: { 200: NotificationWebhook, 400: ApiError, 404: ApiError },
      },
    },
    (request) => webhooks.update(request.user!.id, request.params.id, request.body),
  )

  app.delete(
    '/notification-webhooks/:id',
    {
      schema: {
        tags: ['notifications'],
        description: 'Removes a webhook of the user.',
        params: Params,
        response: { 204: z.null(), 404: ApiError },
      },
    },
    async (request, reply) => {
      webhooks.remove(request.user!.id, request.params.id)
      return reply.code(204).send(null)
    },
  )

  app.post(
    '/notification-webhooks/:id/test',
    {
      schema: {
        tags: ['notifications'],
        description: 'Sends a test notification to a webhook; 502 when its service refuses it.',
        params: Params,
        response: { 204: z.null(), 404: ApiError, 502: ApiError },
      },
    },
    async (request, reply) => {
      const userId = request.user!.id
      const message = webhookTestMessage(settings.forUser(userId).language)
      await webhooks.send(userId, request.params.id, message)
      return reply.code(204).send(null)
    },
  )
}
