import { PublicSettings, UpdateSettingsBody } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { SettingsService } from './settings-service.js'

export const settingsRoutes: FastifyPluginAsyncZod<{ settings: SettingsService }> = async (
  app,
  { settings },
) => {
  app.get('/settings', { schema: { tags: ['settings'], response: { 200: PublicSettings } } }, () =>
    settings.getPublic(),
  )

  app.patch(
    '/settings',
    { schema: { tags: ['settings'], body: UpdateSettingsBody, response: { 200: PublicSettings } } },
    (request) => settings.update(request.body),
  )
}
