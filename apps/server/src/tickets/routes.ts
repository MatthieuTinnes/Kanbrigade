import { createReadStream } from 'node:fs'
import {
  AgentRun,
  ApiError,
  CreateTicketBody,
  Review,
  StartRunBody,
  Ticket,
  TicketAttachment,
  TicketDiff,
  TransitionBody,
  TransitionResult,
  UpdateTicketBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { notFound } from '../lib/http-error.js'
import { ProjectParams, TicketParams as Params } from '../lib/route-params.js'
import type { ProjectService } from '../projects/project-service.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { RunService } from '../runs/run-service.js'
import { tooLarge, type TicketService } from './ticket-service.js'

const AttachmentParams = Params.extend({ name: z.string() })

export const ticketRoutes: FastifyPluginAsyncZod<{
  projects: ProjectService
  tickets: TicketService
  runs: RunService
  workspaces: Workspaces
}> = async (app, { projects, tickets, runs, workspaces }) => {
  const base = '/projects/:projectId/tickets'

  app.get(
    base,
    { schema: { tags: ['tickets'], params: ProjectParams, response: { 200: z.array(Ticket) } } },
    (request) => tickets.list(request.params.projectId),
  )

  app.get(
    `${base}/:id`,
    { schema: { tags: ['tickets'], params: Params, response: { 200: Ticket, 404: ApiError } } },
    (request) => tickets.get(request.params.projectId, request.params.id),
  )

  app.post(
    base,
    {
      schema: {
        tags: ['tickets'],
        params: ProjectParams,
        body: CreateTicketBody,
        response: { 201: Ticket },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await tickets.create(request.params.projectId, request.body)),
  )

  app.patch(
    `${base}/:id`,
    {
      schema: {
        tags: ['tickets'],
        params: Params,
        body: UpdateTicketBody,
        response: { 200: Ticket, 404: ApiError },
      },
    },
    (request) => tickets.update(request.params.projectId, request.params.id, request.body),
  )

  app.post(
    `${base}/:id/archive`,
    {
      schema: {
        tags: ['tickets'],
        description:
          'Archive un ticket terminé : il quitte le tableau et rejoint les archives. Sortir le ' +
          'ticket de la colonne Fait le désarchive.',
        params: Params,
        response: { 200: Ticket, 404: ApiError, 409: ApiError },
      },
    },
    (request) => tickets.archive(request.params.projectId, request.params.id),
  )

  app.post(
    `${base}/:id/unarchive`,
    {
      schema: {
        tags: ['tickets'],
        description: 'Remet un ticket archivé dans la colonne Fait.',
        params: Params,
        response: { 200: Ticket, 404: ApiError },
      },
    },
    (request) => tickets.unarchive(request.params.projectId, request.params.id),
  )

  app.delete(
    `${base}/:id`,
    { schema: { tags: ['tickets'], params: Params, response: { 204: z.null(), 404: ApiError } } },
    async (request, reply) => {
      await tickets.delete(request.params.projectId, request.params.id)
      return reply.code(204).send(null)
    },
  )

  app.post(
    `${base}/:id/attachments`,
    {
      schema: {
        tags: ['tickets'],
        description:
          'Ajoute des pièces jointes (multipart/form-data, un ou plusieurs fichiers) : images ' +
          'png, jpg, gif, webp ou fichiers texte, 10 Mo maximum par fichier.',
        consumes: ['multipart/form-data'],
        params: Params,
        response: { 201: z.array(TicketAttachment), 400: ApiError, 404: ApiError, 413: ApiError },
      },
    },
    async (request, reply) => {
      const files: { name: string; data: Buffer }[] = []
      for await (const part of request.files()) {
        try {
          files.push({ name: part.filename, data: await part.toBuffer() })
        } catch (error) {
          if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
            throw tooLarge(part.filename)
          }
          throw error
        }
      }
      const { projectId, id } = request.params
      return reply.code(201).send(await tickets.addAttachments(projectId, id, files))
    },
  )

  app.get(
    `${base}/:id/attachments/:name`,
    {
      schema: {
        tags: ['tickets'],
        description:
          'Contenu d’une pièce jointe : affichée pour une image, téléchargée pour un fichier texte.',
        // No response schema: the body is the raw file.
        params: AttachmentParams,
      },
    },
    async (request, reply) => {
      const { projectId, id, name } = request.params
      const { path, attachment } = await tickets.attachmentFile(projectId, id, name)
      // Text is downloaded rather than rendered, so an HTML attachment never runs in the app.
      const disposition = attachment.kind === 'image' ? 'inline' : 'attachment'
      return reply
        .type(attachment.mimeType)
        .header('content-length', attachment.size)
        .header('content-disposition', `${disposition}; filename="${attachment.name}"`)
        .header('x-content-type-options', 'nosniff')
        .send(createReadStream(path))
    },
  )

  app.delete(
    `${base}/:id/attachments/:name`,
    {
      schema: {
        tags: ['tickets'],
        params: AttachmentParams,
        response: { 204: z.null(), 404: ApiError },
      },
    },
    async (request, reply) => {
      const { projectId, id, name } = request.params
      await tickets.deleteAttachment(projectId, id, name)
      return reply.code(204).send(null)
    },
  )

  app.get(
    `${base}/:id/runs`,
    { schema: { tags: ['tickets'], params: Params, response: { 200: z.array(AgentRun) } } },
    (request) => runs.list({ projectId: request.params.projectId, ticketId: request.params.id }),
  )

  app.post(
    `${base}/:id/runs`,
    {
      schema: {
        tags: ['tickets'],
        params: Params,
        body: StartRunBody,
        response: { 201: AgentRun, 409: ApiError },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await runs.start(request.params.projectId, request.params.id, request.body)),
  )

  app.post(
    `${base}/:id/transition`,
    {
      schema: {
        tags: ['tickets'],
        description:
          'Moves the ticket to a column and launches its agent (Spec, Dev, Review), or ' +
          'relaunches it in the current column. An agent running on the ticket is stopped first.',
        params: Params,
        body: TransitionBody,
        response: { 200: TransitionResult, 404: ApiError, 409: ApiError, 422: ApiError },
      },
    },
    (request) => runs.transition(request.params.projectId, request.params.id, request.body),
  )

  app.get(
    `${base}/:id/reviews`,
    { schema: { tags: ['tickets'], params: Params, response: { 200: z.array(Review) } } },
    (request) => runs.reviews(request.params.projectId, request.params.id),
  )

  app.get(
    `${base}/:id/diff`,
    { schema: { tags: ['tickets'], params: Params, response: { 200: TicketDiff, 404: ApiError } } },
    async (request) => {
      const project = projects.get(request.params.projectId)
      const ticket = await tickets.get(project.id, request.params.id)
      const diff = await workspaces.diff(project, ticket)
      if (!diff || !ticket.branch) throw notFound('Branche du ticket')
      return { branch: ticket.branch, ...diff }
    },
  )
}
