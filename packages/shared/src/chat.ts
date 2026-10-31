import { z } from 'zod'
import { AgentKind, AnswerQuestionBody, QuestionOption } from './agent-run.js'
import { ColumnId } from './column.js'
import { TicketId } from './ticket.js'

/**
 * Chat agent of a project: reads the repository, creates and edits tickets, to prepare
 * new features. `waiting_input`: it asked a question in the thread.
 */
export const ConversationStatus = z.enum(['idle', 'running', 'waiting_input'])
export type ConversationStatus = z.infer<typeof ConversationStatus>

export const Conversation = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  agent: AgentKind,
  /** Model asked for; empty: the harness default. */
  model: z.string().optional(),
  status: ConversationStatus,
  costUsd: z.number().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Conversation = z.infer<typeof Conversation>

/** Columns the chat agent may put a ticket in: no agent starts there. */
export const CHAT_COLUMNS = ['backlog', 'ready'] as const satisfies readonly ColumnId[]
export const ChatColumn = z.enum(CHAT_COLUMNS)
export type ChatColumn = z.infer<typeof ChatColumn>

/** A ticket as it was around a change of the chat agent, to show and undo the change. */
export const TicketSnapshot = z.object({
  title: z.string(),
  body: z.string(),
  status: ColumnId,
})
export type TicketSnapshot = z.infer<typeof TicketSnapshot>

/** Ticket created or edited by the chat agent, shown as a card with « Annuler ». */
export const ChatTicketAction = z.object({
  type: z.enum(['created', 'updated']),
  ticketId: TicketId,
  /** Absent for a creation. */
  before: TicketSnapshot.optional(),
  after: TicketSnapshot,
  undone: z.boolean(),
})
export type ChatTicketAction = z.infer<typeof ChatTicketAction>

/** Question the agent asks in the thread (its native question tool). */
export const ChatQuestion = z.object({
  header: z.string().optional(),
  options: z.array(QuestionOption),
  multiSelect: z.boolean(),
  answer: z.string().optional(),
})
export type ChatQuestion = z.infer<typeof ChatQuestion>

export const ChatEventKind = z.enum([
  'user',
  'text',
  'tool',
  'mcp',
  'status',
  'error',
  'ticket',
  'question',
])
export type ChatEventKind = z.infer<typeof ChatEventKind>

/** An entry of a conversation's thread. */
export const ChatEvent = z.object({
  id: z.number(),
  conversationId: z.string(),
  kind: ChatEventKind,
  /** Message, tool summary, or the question asked. */
  text: z.string(),
  /** Tool name for `tool` and `mcp`. */
  tool: z.string().optional(),
  ticket: ChatTicketAction.optional(),
  question: ChatQuestion.optional(),
  at: z.string(),
})
export type ChatEvent = z.infer<typeof ChatEvent>

export const CreateConversationBody = z.object({
  /** Harness; absent: the project's spec agent. */
  agent: AgentKind.optional(),
})
export type CreateConversationBody = z.input<typeof CreateConversationBody>

export const SendChatMessageBody = z.object({
  text: z.string().trim().min(1),
  /** Tickets attached to the message (the open ticket…), read by the agent with get_ticket. */
  ticketIds: z.array(TicketId).max(20).default([]),
})
export type SendChatMessageBody = z.input<typeof SendChatMessageBody>

export const AnswerChatQuestionBody = AnswerQuestionBody
export type AnswerChatQuestionBody = AnswerQuestionBody
