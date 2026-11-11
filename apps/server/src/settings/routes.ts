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
          'Réglages de l’utilisateur, complétés par ceux de l’instance (INSTANCE_SETTING_KEYS).',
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
          'Enregistre les réglages de l’utilisateur ; ceux de l’instance, réservés aux administrateurs, sont ignorés s’ils sont renvoyés inchangés.',
        body: UpdateSettingsBody,
        response: { 200: PublicSettings, 403: ApiError },
      },
    },
    (request) =>
      settings.update(request.user!.id, request.body, { admin: request.user!.role === 'admin' }),
  )
}
