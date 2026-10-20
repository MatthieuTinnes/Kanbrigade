import { z } from 'zod'
import { TicketId } from './ticket.js'

export const AgentKind = z.enum(['claude', 'codex'])
export type AgentKind = z.infer<typeof AgentKind>

/** `async` : piloté par SDK ; `sync` : CLI dans un PTY tmux, diffusé vers xterm.js. */
export const AgentMode = z.enum(['async', 'sync'])
export type AgentMode = z.infer<typeof AgentMode>

export const AgentRole = z.enum(['spec', 'dev', 'review'])
export type AgentRole = z.infer<typeof AgentRole>

export const AgentRunStatus = z.enum([
  'queued',
  'running',
  'waiting_input',
  'succeeded',
  'failed',
  'cancelled',
])
export type AgentRunStatus = z.infer<typeof AgentRunStatus>

export const AgentRun = z.object({
  id: z.string(),
  ticketId: TicketId,
  agent: AgentKind,
  mode: AgentMode,
  role: AgentRole,
  status: AgentRunStatus,
  sessionId: z.string().optional(),
  startedAt: z.iso.datetime().optional(),
  finishedAt: z.iso.datetime().optional(),
})
export type AgentRun = z.infer<typeof AgentRun>

/** Question posée par un agent (outil `ask_user` / `AskUserQuestion`). */
export const AgentQuestion = z.object({
  id: z.string(),
  runId: z.string(),
  question: z.string(),
  options: z.array(z.string()).optional(),
})
export type AgentQuestion = z.infer<typeof AgentQuestion>
