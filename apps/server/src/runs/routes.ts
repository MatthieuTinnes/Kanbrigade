import {
  AgentQuestion,
  AgentRun,
  AgentRunStatus,
  AnswerQuestionBody,
  ApiError,
  Review,
  RunEvent,
  SendInputBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ownedProjects } from '../auth/ownership.js'
import type { ProjectService } from '../projects/project-service.js'
import type { RunService } from './run-service.js'

const Params = z.object({ id: z.string() })

export const runRoutes: FastifyPluginAsyncZod<{
  runs: RunService
  projects: ProjectService
}> = async (app, { runs, projects }) => {
  app.get(
    '/runs',
    {
      schema: {
        tags: ['runs'],
        querystring: z.object({
          projectId: z.string().optional(),
          status: z
            .string()
            .optional()
            .transform((s) => (s ? s.split(',') : undefined))
            .pipe(z.array(AgentRunStatus).optional()),
          limit: z.coerce.number().int().min(1).max(500).optional(),
        }),
        response: { 200: z.array(AgentRun) },
      },
    },
    (request) => runs.list({ ...request.query, projectIds: [...ownedProjects(projects, request)] }),
  )

  app.get(
    '/runs/:id',
    { schema: { tags: ['runs'], params: Params, response: { 200: AgentRun, 404: ApiError } } },
    (request) => runs.get(request.params.id),
  )

  app.get(
    '/runs/:id/events',
    { schema: { tags: ['runs'], params: Params, response: { 200: z.array(RunEvent) } } },
    (request) => runs.runEvents(request.params.id),
  )

  app.get(
    '/runs/:id/questions',
    { schema: { tags: ['runs'], params: Params, response: { 200: z.array(AgentQuestion) } } },
    (request) => runs.runQuestions(request.params.id),
  )

  app.get(
    '/runs/:id/review',
    {
      schema: {
        tags: ['runs'],
        description: 'Review the run submitted; null if it submitted none.',
        params: Params,
        response: { 200: Review.nullable() },
      },
    },
    (request) => runs.review(request.params.id) ?? null,
  )

  app.post(
    '/runs/:id/cancel',
    { schema: { tags: ['runs'], params: Params, response: { 200: AgentRun, 409: ApiError } } },
    (request) => runs.cancel(request.params.id),
  )

  app.get(
    '/runs/:id/log',
    {
      schema: {
        tags: ['runs'],
        description: 'Read-only log of a synchronous session (content of the tmux pane).',
        params: Params,
        response: { 200: z.object({ text: z.string() }) },
      },
    },
    async (request) => ({ text: await runs.terminalLog(request.params.id) }),
  )

  app.post(
    '/runs/:id/input',
    {
      schema: {
        tags: ['runs'],
        description: 'Sends a short instruction to a synchronous session.',
        params: Params,
        body: SendInputBody,
        response: { 204: z.null(), 409: ApiError },
      },
    },
    async (request, reply) => {
      await runs.sendInput(request.params.id, request.body.text)
      return reply.code(204).send(null)
    },
  )

  app.get(
    '/questions',
    {
      schema: {
        tags: ['questions'],
        querystring: z.object({ projectId: z.string().optional() }),
        response: { 200: z.array(AgentQuestion) },
      },
    },
    (request) => {
      const mine = ownedProjects(projects, request)
      return runs.pendingQuestions(request.query.projectId).filter((q) => mine.has(q.projectId))
    },
  )

  app.post(
    '/questions/:id/answer',
    {
      schema: {
        tags: ['questions'],
        params: Params,
        body: AnswerQuestionBody,
        response: { 200: AgentQuestion, 409: ApiError },
      },
    },
    (request) => runs.answer(request.params.id, request.body),
  )
}
