import { createReadStream } from 'node:fs'
import {
  AgentRun,
  ApiError,
  CreateTicketBody,
  Review,
  ReworkBody,
  StartRunBody,
  Ticket,
  TicketAttachment,
  TicketDiff,
  TicketId,
  UpdateTicketBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { notFound } from '../lib/http-error.js'
import type { ProjectService } from '../projects/project-service.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { RunService } from '../runs/run-service.js'
import { tooLarge, type TicketService } from './ticket-service.js'

const ProjectParams = z.object({ projectId: z.string() })
const Params = ProjectParams.extend({ id: TicketId })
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
    `${base}/:id/rework`,
    {
      schema: {
        tags: ['tickets'],
        description:
          'Renvoie le ticket à l’agent dev avec des remarques de review : il repasse en Dev.',
        params: Params,
        body: ReworkBody,
        response: { 201: AgentRun, 409: ApiError },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await runs.rework(request.params.projectId, request.params.id, request.body)),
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
