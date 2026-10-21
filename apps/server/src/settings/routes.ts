import { AgentCliStatus, AgentModels, PublicSettings, UpdateSettingsBody } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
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

  app.get(
    '/settings/agents',
    { schema: { tags: ['settings'], response: { 200: z.array(AgentCliStatus) } } },
    () => settings.agentStatus(),
  )

  app.get(
    '/settings/models',
    { schema: { tags: ['settings'], response: { 200: AgentModels } } },
    () => settings.agentModels(),
  )
}
