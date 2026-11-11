import { z } from 'zod'
import { AgentQuestion, AgentRun, Review, RunEvent } from './agent-run.js'
import { ChatEvent, Conversation } from './chat.js'
import { DevTool } from './dev-tool.js'
import { DevApk, ForgeCli, TicketForgeStatus } from './forge.js'
import { Harness } from './harness.js'
import { Preview } from './preview.js'
import { ProjectSummary } from './project.js'
import { Skill } from './skill.js'
import { Ticket, TicketId } from './ticket.js'

const ProjectScoped = { projectId: z.string() }

/**
 * Single event stream of the platform, consumed by the WebSocket
 * and by the notifications module (Apprise).
 */
export const ServerEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project.updated'), project: ProjectSummary }),
  z.object({ type: z.literal('project.deleted'), projectId: z.string() }),
  z.object({ type: z.literal('ticket.created'), ...ProjectScoped, ticket: Ticket }),
  z.object({ type: z.literal('ticket.updated'), ...ProjectScoped, ticket: Ticket }),
  z.object({ type: z.literal('ticket.deleted'), ...ProjectScoped, ticketId: TicketId }),
  z.object({ type: z.literal('run.updated'), run: AgentRun }),
  z.object({ type: z.literal('run.event'), event: RunEvent }),
  z.object({ type: z.literal('agent.question'), question: AgentQuestion }),
  z.object({ type: z.literal('question.answered'), question: AgentQuestion }),
  z.object({ type: z.literal('review.done'), review: Review }),
  z.object({ type: z.literal('conversation.updated'), conversation: Conversation }),
  z.object({
    type: z.literal('conversation.deleted'),
    ...ProjectScoped,
    conversationId: z.string(),
  }),
  /** New entry of a conversation's thread, or an entry updated (undone change, answer). */
  z.object({ type: z.literal('conversation.event'), event: ChatEvent }),
  z.object({
    type: z.literal('pr.created'),
    ...ProjectScoped,
    ticketId: TicketId,
    url: z.string(),
  }),
  z.object({ type: z.literal('forge.updated'), status: TicketForgeStatus }),
  z.object({ type: z.literal('devApk.updated'), apk: DevApk }),
  z.object({ type: z.literal('harness.updated'), harness: Harness }),
  z.object({ type: z.literal('forgeCli.updated'), cli: ForgeCli }),
  z.object({ type: z.literal('devTool.updated'), tool: DevTool }),
  z.object({ type: z.literal('preview.updated'), preview: Preview }),
  /** Skill of the library of `userId`. */
  z.object({ type: z.literal('skill.updated'), userId: z.string(), skill: Skill }),
  z.object({ type: z.literal('skill.deleted'), userId: z.string(), name: z.string() }),
  /** The settings of `userId` changed: the browser reads them again (they hold secrets). */
  z.object({ type: z.literal('settings.updated'), userId: z.string() }),
  z.object({
    type: z.literal('pr.merged'),
    ...ProjectScoped,
    ticketId: TicketId,
    ticketTitle: z.string(),
    url: z.string(),
  }),
  z.object({
    type: z.literal('ci.failed'),
    ...ProjectScoped,
    ticketId: TicketId,
    ticketTitle: z.string(),
    url: z.string(),
    /** Failed jobs. */
    checks: z.array(z.string()),
  }),
  z.object({
    type: z.literal('apk.ready'),
    ...ProjectScoped,
    ticketId: TicketId,
    ticketTitle: z.string(),
    downloadPath: z.string(),
  }),
])
export type ServerEvent = z.infer<typeof ServerEvent>
