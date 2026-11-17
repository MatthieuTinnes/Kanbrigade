import {
  AnswerChatQuestionBody,
  ApiError,
  ChatEvent,
  Conversation,
  ConversationMatch,
  CreateConversationBody,
  SearchConversationsQuery,
  SendChatMessageBody,
  UpdateConversationBody,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ownedProjects } from '../auth/ownership.js'
import { ProjectParams } from '../lib/route-params.js'
import type { ProjectService } from '../projects/project-service.js'
import type { ChatService } from './chat-service.js'

const Params = z.object({ id: z.string() })
const EventParams = Params.extend({ eventId: z.coerce.number().int().positive() })

export const chatRoutes: FastifyPluginAsyncZod<{
  chat: ChatService
  projects: ProjectService
}> = async (app, { chat, projects }) => {
  app.get(
    '/conversations',
    {
      schema: {
        tags: ['chat'],
        description: 'The conversations of every project of the user.',
        response: { 200: z.array(Conversation) },
      },
    },
    (request) => chat.list([...ownedProjects(projects, request)]),
  )

  app.get(
    '/conversations/search',
    {
      schema: {
        tags: ['chat'],
        description: 'Searches the messages of the conversations of every project of the user.',
        querystring: SearchConversationsQuery,
        response: { 200: z.array(ConversationMatch) },
      },
    },
    (request) => chat.search([...ownedProjects(projects, request)], request.query.q),
  )

  app.get(
    '/projects/:projectId/conversations',
    {
      schema: {
        tags: ['chat'],
        params: ProjectParams,
        response: { 200: z.array(Conversation) },
      },
    },
    (request) => chat.list([request.params.projectId]),
  )

  app.get(
    '/projects/:projectId/conversations/search',
    {
      schema: {
        tags: ['chat'],
        description: 'Searches the messages of the project’s conversations.',
        params: ProjectParams,
        querystring: SearchConversationsQuery,
        response: { 200: z.array(ConversationMatch) },
      },
    },
    (request) => chat.search([request.params.projectId], request.query.q),
  )

  app.post(
    '/projects/:projectId/conversations',
    {
      schema: {
        tags: ['chat'],
        params: ProjectParams,
        body: CreateConversationBody,
        response: { 201: Conversation, 422: ApiError },
      },
    },
    async (request, reply) =>
      reply.code(201).send(chat.create(request.params.projectId, request.body)),
  )

  app.get(
    '/conversations/:id',
    { schema: { tags: ['chat'], params: Params, response: { 200: Conversation, 404: ApiError } } },
    (request) => chat.get(request.params.id),
  )

  app.patch(
    '/conversations/:id',
    {
      schema: {
        tags: ['chat'],
        description: 'Renames or pins the conversation, or changes the model of its next messages.',
        params: Params,
        body: UpdateConversationBody,
        response: { 200: Conversation, 409: ApiError },
      },
    },
    (request) => chat.update(request.params.id, request.body),
  )

  app.delete(
    '/conversations/:id',
    { schema: { tags: ['chat'], params: Params, response: { 204: z.null(), 404: ApiError } } },
    async (request, reply) => {
      chat.delete(request.params.id)
      return reply.code(204).send(null)
    },
  )

  app.get(
    '/conversations/:id/events',
    { schema: { tags: ['chat'], params: Params, response: { 200: z.array(ChatEvent) } } },
    (request) => chat.thread(request.params.id),
  )

  app.post(
    '/conversations/:id/messages',
    {
      schema: {
        tags: ['chat'],
        description: 'Envoie un message à l’agent de discussion, qui répond dans le fil.',
        params: Params,
        body: SendChatMessageBody,
        response: { 202: Conversation, 409: ApiError },
      },
    },
    async (request, reply) =>
      reply.code(202).send(await chat.send(request.params.id, request.body)),
  )

  app.post(
    '/conversations/:id/cancel',
    { schema: { tags: ['chat'], params: Params, response: { 200: Conversation, 409: ApiError } } },
    (request) => chat.cancel(request.params.id),
  )

  app.post(
    '/conversations/:id/events/:eventId/answer',
    {
      schema: {
        tags: ['chat'],
        params: EventParams,
        body: AnswerChatQuestionBody,
        response: { 200: ChatEvent, 409: ApiError },
      },
    },
    (request) => chat.answer(request.params.id, request.params.eventId, request.body),
  )

  app.post(
    '/conversations/:id/events/:eventId/undo',
    {
      schema: {
        tags: ['chat'],
        description: 'Annule la création ou la modification d’un ticket par l’agent.',
        params: EventParams,
        response: { 200: ChatEvent, 409: ApiError },
      },
    },
    (request) => chat.undo(request.params.id, request.params.eventId),
  )
}
