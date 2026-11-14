import {
  ApiError,
  PushDevice,
  PushKey,
  PushSubscriptionBody,
  PushTestResult,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { SettingsService } from '../settings/settings-service.js'
import { testMessage } from './messages.js'
import type { PushService } from './push-service.js'

export const pushRoutes: FastifyPluginAsyncZod<{
  push: PushService
  settings: SettingsService
}> = async (app, { push, settings }) => {
  app.get(
    '/push/key',
    {
      schema: {
        tags: ['notifications'],
        description: 'Public VAPID key: the `applicationServerKey` of the browsers’ subscriptions.',
        response: { 200: PushKey },
      },
    },
    () => ({ publicKey: push.publicKey }),
  )

  app.get(
    '/push/devices',
    {
      schema: {
        tags: ['notifications'],
        description: 'Devices that receive the user’s notifications.',
        response: { 200: z.array(PushDevice) },
      },
    },
    (request) => push.devices(request.user!.id),
  )

  app.post(
    '/push/devices',
    {
      schema: {
        tags: ['notifications'],
        description:
          'Records the browser’s push subscription; a browser already known moves to this user.',
        body: PushSubscriptionBody,
        response: { 201: PushDevice },
      },
    },
    async (request, reply) => reply.code(201).send(push.subscribe(request.user!.id, request.body)),
  )

  app.delete(
    '/push/devices/:id',
    {
      schema: {
        tags: ['notifications'],
        description: 'Stops the notifications of one of the user’s devices.',
        params: z.object({ id: z.string() }),
        response: { 204: z.null(), 404: ApiError },
      },
    },
    async (request, reply) => {
      push.unsubscribe(request.user!.id, request.params.id)
      return reply.code(204).send(null)
    },
  )

  app.post(
    '/push/test',
    {
      schema: {
        tags: ['notifications'],
        description: 'Sends a test notification to every device of the user.',
        response: { 200: PushTestResult },
      },
    },
    async (request) => {
      const userId = request.user!.id
      const sent = await push.notify(userId, testMessage(settings.forUser(userId).language))
      return { sent }
    },
  )
}
