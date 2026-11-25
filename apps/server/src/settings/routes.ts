import { ApiError, PublicSettings, UpdateSettingsBody } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { SettingsService } from './settings-service.js'

export const settingsRoutes: FastifyPluginAsyncZod<{ settings: SettingsService }> = async (
  app,
  { settings },
) => {
  app.get(
    '/settings',
    {
      schema: {
        tags: ['settings'],
        description:
          'Settings of the user, completed by those of the instance (INSTANCE_SETTING_KEYS).',
        response: { 200: PublicSettings },
      },
    },
    (request) => settings.getPublic(request.user!.id),
  )

  app.patch(
    '/settings',
    {
      schema: {
        tags: ['settings'],
        description:
          'Saves the settings of the user; those of the instance, reserved for administrators, are ignored when sent back unchanged.',
        body: UpdateSettingsBody,
        response: { 200: PublicSettings, 403: ApiError },
      },
    },
    (request) =>
      settings.update(request.user!.id, request.body, { admin: request.user!.role === 'admin' }),
  )
}
