import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  ApiError,
  CreateRepositoryBody,
  ForgeTokenStatus,
  Project,
  TicketForgeStatus,
  TicketId,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { notFound } from '../lib/http-error.js'
import type { ForgeService } from './forge-service.js'

const TicketParams = z.object({ projectId: z.string(), id: TicketId })

export const forgeRoutes: FastifyPluginAsyncZod<{ forge: ForgeService }> = async (
  app,
  { forge },
) => {
  app.get(
    '/forge',
    {
      schema: {
        tags: ['forges'],
        description: 'État des PR, de la CI et des APK des tickets (d’un projet ou de tous).',
        querystring: z.object({ projectId: z.string().optional() }),
        response: { 200: z.array(TicketForgeStatus) },
      },
    },
    (request) => forge.list(request.query.projectId),
  )

  app.post(
    '/projects/repository',
    {
      schema: {
        tags: ['projects'],
        description:
          'Crée un dépôt sur GitHub ou GitLab (visibilité au choix), puis le projet qui le clone.',
        body: CreateRepositoryBody,
        response: { 202: Project, 409: ApiError, 422: ApiError },
      },
    },
    async (request, reply) => reply.code(202).send(await forge.createRepository(request.body)),
  )

  app.get(
    '/projects/:projectId/tickets/:id/forge',
    {
      schema: {
        tags: ['forges'],
        params: TicketParams,
        response: { 200: TicketForgeStatus, 404: ApiError },
      },
    },
    (request) => {
      const status = forge.get(request.params.projectId, request.params.id)
      if (!status) throw notFound('PR suivie')
      return status
    },
  )

  app.post(
    '/projects/:projectId/tickets/:id/forge/refresh',
    {
      schema: {
        tags: ['forges'],
        description: 'Interroge la forge tout de suite (PR, CI, APK).',
        params: TicketParams,
        response: { 200: TicketForgeStatus, 404: ApiError },
      },
    },
    async (request) => {
      const status = await forge.refresh(request.params.projectId, request.params.id)
      if (!status) throw notFound('PR du ticket')
      return status
    },
  )

  app.get(
    '/apks/:token/:fileName',
    {
      schema: {
        tags: ['forges'],
        description:
          'Télécharge l’APK produit par la CI. Le jeton aléatoire du lien sert de clé : ' +
          'c’est l’adresse du QR code.',
        params: z.object({ token: z.string(), fileName: z.string() }),
      },
    },
    async (request, reply) => {
      const apk = forge.apkFile(request.params.token)
      const size = apk && (await stat(apk.path).catch(() => undefined))?.size
      if (!apk || size === undefined) throw notFound('APK')
      return reply
        .type('application/vnd.android.package-archive')
        .header('content-length', size)
        .header('content-disposition', `attachment; filename="${apk.fileName.replace(/"/g, '')}"`)
        .header('cache-control', 'private, max-age=3600')
        .send(createReadStream(apk.path))
    },
  )

  app.get(
    '/settings/forges',
    {
      schema: {
        tags: ['settings'],
        description: 'Jetons GitHub et GitLab utilisés pour lire PR, CI et artefacts.',
        response: { 200: z.array(ForgeTokenStatus) },
      },
    },
    () => forge.tokenStatus(),
  )
}
