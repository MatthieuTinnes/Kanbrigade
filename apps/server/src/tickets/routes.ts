import {
  AgentRun,
  ApiError,
  CreateTicketBody,
  Review,
  ReworkBody,
  StartRunBody,
  Ticket,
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
import type { TicketService } from './ticket-service.js'

const ProjectParams = z.object({ projectId: z.string() })
const Params = ProjectParams.extend({ id: TicketId })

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
