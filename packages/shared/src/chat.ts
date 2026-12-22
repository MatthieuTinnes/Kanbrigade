import { z } from 'zod'
import { AgentProfile } from './agent-profile.js'
import { AgentKind, AnswerQuestionBody, ModelName, QuestionOption } from './agent-run.js'
import { AutomationInput } from './automation.js'
import { ColumnId, Workflow } from './column.js'
import { McpRole, McpServerConfig } from './mcp-server.js'
import { Effort } from './harness.js'
import { DefaultAgents } from './project.js'
import { SkillSource } from './skill.js'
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
  /** Empty until the first message: the interface shows its own "New conversation". */
  title: z.string(),
  agent: AgentKind,
  /** Model asked for; empty: the harness default. */
  model: z.string().optional(),
  /** Reasoning effort asked for; empty: the model's default. */
  effort: z.string().optional(),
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

/** A skill as it was around a change of the chat agent: enough to put it back. */
export const SkillSnapshot = z.object({
  content: z.string(),
  source: SkillSource,
  /** Files of the skill's folder, `SKILL.md` included. */
  files: z.array(z.string()),
})
export type SkillSnapshot = z.infer<typeof SkillSnapshot>

/** A project's workflow and the harness of its profiles, around a change of the chat agent. */
export const WorkflowSnapshot = z.object({ workflow: Workflow, defaultAgents: DefaultAgents })
export type WorkflowSnapshot = z.infer<typeof WorkflowSnapshot>

/** Ticket a new workflow moved out of a removed column (`columnMoves`). */
export const ChatTicketMove = z.object({ ticketId: TicketId, from: ColumnId, to: ColumnId })
export type ChatTicketMove = z.infer<typeof ChatTicketMove>

/** Roles of each project of the owner that had a deleted MCP server or skill, to put them back. */
const ProjectRoles = z.record(z.string(), z.array(McpRole))

const settingsChange = {
  type: z.enum(['created', 'updated', 'deleted']),
  undone: z.boolean(),
}

/**
 * Setting of the project owner changed by the chat agent, shown with « Annuler ». `before` is
 * absent for a creation, `after` for a deletion. Header and env values of the MCP servers are
 * masked in the events sent to the browser.
 */
export const ChatSettingsAction = z.discriminatedUnion('target', [
  z.object({
    target: z.literal('mcpServer'),
    ...settingsChange,
    name: z.string(),
    before: McpServerConfig.optional(),
    after: McpServerConfig.optional(),
    projects: ProjectRoles.optional(),
  }),
  z.object({
    target: z.literal('skill'),
    ...settingsChange,
    name: z.string(),
    before: SkillSnapshot.optional(),
    after: SkillSnapshot.optional(),
    projects: ProjectRoles.optional(),
  }),
  z.object({
    target: z.literal('agentProfile'),
    ...settingsChange,
    name: z.string(),
    before: AgentProfile.optional(),
    after: AgentProfile.optional(),
  }),
  /** Roles of a project that get a catalog server (`name`). */
  z.object({
    target: z.literal('projectMcpServers'),
    ...settingsChange,
    projectId: z.string(),
    name: z.string(),
    before: z.array(McpRole),
    after: z.array(McpRole),
  }),
  /** Roles of a project that get a library skill (`name`). */
  z.object({
    target: z.literal('projectSkills'),
    ...settingsChange,
    projectId: z.string(),
    name: z.string(),
    before: z.array(McpRole),
    after: z.array(McpRole),
  }),
  z.object({
    target: z.literal('workflow'),
    ...settingsChange,
    projectId: z.string(),
    /** Name of the project. */
    name: z.string(),
    before: WorkflowSnapshot,
    after: WorkflowSnapshot,
    moves: z.array(ChatTicketMove),
  }),
  z.object({
    target: z.literal('automation'),
    ...settingsChange,
    projectId: z.string(),
    id: z.string(),
    name: z.string(),
    before: AutomationInput.optional(),
    after: AutomationInput.optional(),
  }),
])
export type ChatSettingsAction = z.infer<typeof ChatSettingsAction>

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
  'settings',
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
  settings: ChatSettingsAction.optional(),
  question: ChatQuestion.optional(),
  at: z.string(),
})
export type ChatEvent = z.infer<typeof ChatEvent>

export const CreateConversationBody = z.object({
  /** Harness; absent: the project's spec agent. */
  agent: AgentKind.optional(),
  /** Model; absent or empty: the project's spec model for this harness, then the application's. */
  model: ModelName.optional(),
  /**
   * Reasoning effort; absent or empty: the project's spec effort for this harness, then the
   * application's.
   */
  effort: Effort.optional(),
})
export type CreateConversationBody = z.input<typeof CreateConversationBody>

export const ConversationTitle = z.string().trim().min(1).max(120)

export const UpdateConversationBody = z.object({
  /** Model of the next messages; empty: the harness default. */
  model: ModelName.optional(),
  /** Reasoning effort of the next messages; empty: the model's default. */
  effort: Effort.optional(),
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
