import { z } from 'zod'
import { AgentKind, AnswerQuestionBody, ModelName, QuestionOption } from './agent-run.js'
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
  /** Other projects cited in the conversation: the agent reads their code and tickets. */
  linkedProjectIds: z.array(z.string()),
  /** Kept at the top of the history. */
  pinned: z.boolean(),
  /** Tickets the agent created or changed in the conversation, changes undone excluded. */
  ticketCount: z.number().int().nonnegative(),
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
  /** Project of the ticket; absent (older entries): the conversation's project. */
  projectId: z.string().optional(),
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
  /** Model; absent or empty: the project's spec model for this harness, then the application's. */
  model: ModelName.optional(),
})
export type CreateConversationBody = z.input<typeof CreateConversationBody>

export const ConversationTitle = z.string().trim().min(1).max(120)

export const UpdateConversationBody = z.object({
  /** Model of the next messages; empty: the harness default. */
  model: ModelName.optional(),
  title: ConversationTitle.optional(),
  pinned: z.boolean().optional(),
})
export type UpdateConversationBody = z.input<typeof UpdateConversationBody>

export const SendChatMessageBody = z.object({
  text: z.string().trim().min(1),
  /** Tickets attached to the message (the open ticket, `#12`…), read by the agent with get_ticket. */
  ticketIds: z.array(TicketId).max(20).default([]),
  /** Other projects cited (`@projet`): the agent reads their code and tickets from then on. */
  projectIds: z.array(z.string()).max(10).default([]),
})
export type SendChatMessageBody = z.input<typeof SendChatMessageBody>

export const SearchConversationsQuery = z.object({ q: z.string().trim().min(2).max(100) })
export type SearchConversationsQuery = z.infer<typeof SearchConversationsQuery>

/** A conversation whose messages contain the text searched, with the passage found. */
export const ConversationMatch = z.object({
  conversationId: z.string(),
  eventId: z.number(),
  /** Passage of the message around the text found. */
  snippet: z.string(),
})
export type ConversationMatch = z.infer<typeof ConversationMatch>

export const AnswerChatQuestionBody = AnswerQuestionBody
export type AnswerChatQuestionBody = AnswerQuestionBody

/** A `#12` or `@projet` being typed, just before the caret. */
export interface MentionQuery {
  kind: '#' | '@'
  query: string
  /** Index of the `#` or `@` in the text. */
  start: number
}

/** The mention being typed at `caret`, if any: after a space or at the start of a line. */
export function mentionAt(text: string, caret: number): MentionQuery | undefined {
  const match = /(^|\s)([#@])([\p{L}\p{N}_-]*)$/u.exec(text.slice(0, caret))
  if (!match) return undefined
  return { kind: match[2] as '#' | '@', query: match[3]!, start: caret - match[3]!.length - 1 }
}

/** Piece of a message: plain text, or a mention of a ticket or a project. */
export type MentionSegment =
  { text: string } | { text: string; ticketId: number } | { text: string; projectId: string }

/** Splits a message on its `#12` and `@projet` mentions (not on e-mails or `page#ancre`). */
export function mentionSegments(text: string): MentionSegment[] {
  const segments: MentionSegment[] = []
  let last = 0
  for (const match of text.matchAll(/(^|[^\p{L}\p{N}_&/#@.])([#@])([a-z0-9][a-z0-9-]*)/giu)) {
    const [, prefix, sign, raw] = match
    const value = raw!.replace(/-+$/, '')
    if (sign === '#' && !/^\d+$/.test(value)) continue
    const start = match.index + prefix!.length
    if (start > last) segments.push({ text: text.slice(last, start) })
    const mention = `${sign}${value}`
    segments.push(
      sign === '#'
        ? { text: mention, ticketId: Number(value) }
        : { text: mention, projectId: value.toLowerCase() },
    )
    last = start + mention.length
  }
  if (last < text.length) segments.push({ text: text.slice(last) })
  return segments
}

/** Ticket numbers (`#12`) and project ids (`@projet`) cited in a message, each once. */
export function parseMentions(text: string): { ticketIds: number[]; projectIds: string[] } {
  const ticketIds = new Set<number>()
  const projectIds = new Set<string>()
  for (const segment of mentionSegments(text)) {
    if ('ticketId' in segment) ticketIds.add(segment.ticketId)
    if ('projectId' in segment) projectIds.add(segment.projectId)
  }
  return { ticketIds: [...ticketIds], projectIds: [...projectIds] }
}
