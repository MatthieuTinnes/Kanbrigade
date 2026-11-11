import {
  ApiError,
  Preview,
  PREVIEW_CLOSE_CODES,
  PreviewClientMessage,
  TicketId,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { TicketParams as Params } from '../lib/route-params.js'
import { ownedProjects } from '../auth/ownership.js'
import type { TabViewer } from '../browser/browser-tab.js'
import type { ProjectService } from '../projects/project-service.js'
import type { PreviewService } from './preview-service.js'

export const previewRoutes: FastifyPluginAsyncZod<{
  previews: PreviewService
  projects: ProjectService
}> = async (app, { previews, projects }) => {
  const path = '/projects/:projectId/tickets/:id/preview'

  app.get(
    '/previews',
    {
      schema: {
        tags: ['previews'],
        description:
          'Prévisualisations en cours (applications des tickets lancées sur le serveur).',
        response: { 200: z.array(Preview) },
      },
    },
    (request) => {
      const mine = ownedProjects(projects, request)
      return previews.list().filter((preview) => mine.has(preview.projectId))
    },
  )

  app.get(
    path,
    { schema: { tags: ['previews'], params: Params, response: { 200: Preview } } },
    (request) => previews.get(request.params.projectId, request.params.id),
  )

  app.post(
    path,
    {
      schema: {
        tags: ['previews'],
        description:
          'Lance l’application du ticket depuis son worktree ; l’état suit par `preview.updated`.',
        params: Params,
        response: { 202: Preview, 404: ApiError, 409: ApiError, 422: ApiError },
      },
    },
    async (request, reply) =>
      reply.code(202).send(await previews.start(request.params.projectId, request.params.id)),
  )

  app.delete(
    path,
    { schema: { tags: ['previews'], params: Params, response: { 200: Preview } } },
    (request) => previews.stop(request.params.projectId, request.params.id),
  )
}

/**
 * Viewer of a preview: JSON messages both ways (`PreviewServerMessage`, `PreviewClientMessage`),
 * and the browser's screen from the server as binary JPEG images.
 */
export const previewSocketRoutes: FastifyPluginAsyncZod<{ previews: PreviewService }> = async (
  app,
  { previews },
) => {
  app.get<{ Params: { projectId: string; id: string } }>(
    '/ws/previews/:projectId/:id',
    { websocket: true },
    (socket, request) => {
      const ticketId = TicketId.safeParse(request.params.id)
      const viewer: TabViewer = {
        frame: (jpeg) =>
          new Promise<void>((resolve) => {
            if (socket.readyState !== socket.OPEN) return resolve()
            socket.send(jpeg, { binary: true }, () => resolve())
          }),
        send: (message) => {
          if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
        },
        close: (reason, takenOver) =>
          socket.close(
            takenOver ? PREVIEW_CLOSE_CODES.takenOver : PREVIEW_CLOSE_CODES.closed,
            reason,
          ),
      }
      let attached
      try {
        if (!ticketId.success) throw new Error('Ticket invalide')
        attached = previews.attach(request.params.projectId, ticketId.data, viewer)
      } catch {
        socket.close(
          PREVIEW_CLOSE_CODES.notFound,
          'Aucune prévisualisation en cours pour ce ticket',
        )
        return
      }
      const { handle, detach } = attached
      socket.on('message', (raw: Buffer, binary: boolean) => {
        if (binary) return
        let data: unknown
        try {
          data = JSON.parse(raw.toString())
        } catch {
          return
        }
        const message = PreviewClientMessage.safeParse(data)
        if (!message.success) return
        handle(message.data).catch((error: unknown) =>
          request.log.debug({ err: error }, 'preview input failed'),
        )
      })
      socket.on('close', detach)
    },
  )
}
