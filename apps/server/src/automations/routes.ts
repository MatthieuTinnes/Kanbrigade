import {
  ApiError,
  Automation,
  AutomationExecution,
  AutomationExecutionDetail,
  AutomationInput,
  AutomationPreview,
  AutomationPreviewBody,
  AutomationSettings,
  AutomationStatus,
  JournalEntry,
  LaunchAutomationBody,
  ProjectAutomations,
  UpdateAutomationSettingsBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ownedProjects } from '../auth/ownership.js'
import type { ProjectService } from '../projects/project-service.js'
import type { AutomationService } from './automation-service.js'

const Project = z.object({ projectId: z.string() })
const OfAutomation = Project.extend({ automationId: z.string() })
const OfExecution = Project.extend({ executionId: z.string() })
const OfEntry = Project.extend({ entryId: z.coerce.number().int().positive() })

const tags = ['automations']
const BASE = '/projects/:projectId/automations'

export const automationRoutes: FastifyPluginAsyncZod<{
  automations: AutomationService
  projects: ProjectService
}> = async (app, { automations, projects }) => {
  app.get(
    '/automations',
    {
      schema: {
        tags,
        description: 'Automations of every project, with their settings and latest journal lines.',
        response: { 200: z.array(ProjectAutomations) },
      },
    },
    (request) => automations.overview(ownedProjects(projects, request)),
  )

  app.get(
    '/automations/executions',
    {
      schema: {
        tags,
        description: 'Executions of every project that wait or are at work, oldest first.',
        response: { 200: z.array(AutomationExecution) },
      },
    },
    (request) => automations.openExecutions(ownedProjects(projects, request)),
  )

  app.get(
    BASE,
    { schema: { tags, params: Project, response: { 200: z.array(Automation) } } },
    (request) => automations.list(request.params.projectId),
  )

  app.post(
    BASE,
    {
      schema: {
        tags,
        description: 'Creates an automation; 400 with the reason if it cannot run.',
        params: Project,
        body: AutomationInput,
        response: { 201: Automation, 400: ApiError },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await automations.create(request.params.projectId, request.body)),
  )

  app.put(
    `${BASE}/:automationId`,
    {
      schema: {
        tags,
        params: OfAutomation,
        body: AutomationInput,
        response: { 200: Automation, 400: ApiError, 404: ApiError },
      },
    },
    ({ params, body }) => automations.update(params.projectId, params.automationId, body),
  )

  app.patch(
    `${BASE}/:automationId`,
    {
      schema: {
        tags,
        description: 'Switches an automation on or off.',
        params: OfAutomation,
        body: z.object({ enabled: z.boolean() }),
        response: { 200: Automation, 400: ApiError, 404: ApiError },
      },
    },
    ({ params, body }) =>
      automations.setEnabled(params.projectId, params.automationId, body.enabled),
  )

  app.delete(
    `${BASE}/:automationId`,
    { schema: { tags, params: OfAutomation, response: { 204: z.null(), 404: ApiError } } },
    async ({ params }, reply) => {
      await automations.delete(params.projectId, params.automationId)
      return reply.code(204).send(null)
    },
  )

  app.post(
    `${BASE}/:automationId/run`,
    {
      schema: {
        tags,
        description:
          'Launches an automation by hand, on an item of its preview (`key`) or right away for a ' +
          'schedule.',
        params: OfAutomation,
        body: LaunchAutomationBody,
        response: { 200: AutomationExecution, 404: ApiError, 409: ApiError },
      },
    },
    ({ params, body }) => automations.launch(params.projectId, params.automationId, body.key),
  )

  app.get(
    `${BASE}/settings`,
    { schema: { tags, params: Project, response: { 200: AutomationSettings } } },
    (request) => automations.getSettings(request.params.projectId),
  )

  app.patch(
    `${BASE}/settings`,
    {
      schema: {
        tags,
        description: 'Main switch of the automations of the project.',
        params: Project,
        body: UpdateAutomationSettingsBody,
        response: { 200: AutomationSettings, 400: ApiError },
      },
    },
    ({ params, body }) => automations.updateSettings(params.projectId, body),
  )

  app.get(
    `${BASE}/status`,
    {
      schema: {
        tags,
        description: 'State of the forge account the automations act with.',
        params: Project,
        response: { 200: AutomationStatus },
      },
    },
    (request) => automations.status(request.params.projectId),
  )

  app.post(
    `${BASE}/preview`,
    {
      schema: {
        tags,
        description: 'Items a trigger matches now, or its next dates. Launches nothing.',
        params: Project,
        body: AutomationPreviewBody,
        response: { 200: AutomationPreview, 400: ApiError, 422: ApiError },
      },
    },
    ({ params, body }) => automations.preview(params.projectId, body),
  )

  app.post(
    `${BASE}/poll`,
    {
      schema: {
        tags,
        description: 'Reads the triggers of the project now.',
        params: Project,
        response: { 200: AutomationStatus },
      },
    },
    async ({ params }) => {
      await automations.poll(params.projectId)
      return automations.status(params.projectId)
    },
  )

  app.get(
    `${BASE}/executions`,
    {
      schema: {
        tags,
        params: Project,
        querystring: z.object({ automationId: z.string().optional() }),
        response: { 200: z.array(AutomationExecution) },
      },
    },
    ({ params, query }) => automations.executions(params.projectId, query.automationId),
  )

  app.get(
    `${BASE}/executions/:executionId`,
    {
      schema: {
        tags,
        params: OfExecution,
        response: { 200: AutomationExecutionDetail, 404: ApiError },
      },
    },
    ({ params }) => automations.execution(params.projectId, params.executionId),
  )

  const actions = {
    approve: 'Merges the pull request, if every condition still holds.',
    reject: 'Refuses the merge.',
    stop: 'Stops the execution, and its agent.',
    retry: 'Handles the event of a failed or abandoned execution again.',
  }
  const run = {
    approve: automations.approve.bind(automations),
    reject: automations.reject.bind(automations),
    stop: automations.cancel.bind(automations),
    retry: automations.retry.bind(automations),
  }
  for (const action of Object.keys(actions) as (keyof typeof actions)[]) {
    app.post(
      `${BASE}/executions/:executionId/${action}`,
      {
        schema: {
          tags,
          description: actions[action],
          params: OfExecution,
          response: { 200: AutomationExecution, 404: ApiError, 409: ApiError },
        },
      },
      ({ params }) => run[action](params.projectId, params.executionId),
    )
  }

  app.get(
    `${BASE}/journal`,
    { schema: { tags, params: Project, response: { 200: z.array(JournalEntry) } } },
    (request) => automations.journal(request.params.projectId),
  )

  app.post(
    `${BASE}/journal/:entryId/run`,
    {
      schema: {
        tags,
        description: 'Launches by hand an event that was set aside.',
        params: OfEntry,
        response: { 200: AutomationExecution, 404: ApiError, 409: ApiError },
      },
    },
    ({ params }) => automations.launchEntry(params.projectId, params.entryId),
  )
}
