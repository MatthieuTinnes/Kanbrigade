import { z } from 'zod'
import { AgentRole, ColumnId } from './column.js'
import { Effort, HARNESSES, HarnessId } from './harness.js'
import { Ticket, TicketId } from './ticket.js'

/** The agent of a run is the harness that drives it. */
export const AgentKind = HarnessId
export type AgentKind = HarnessId

export const AGENT_LABELS = Object.fromEntries(
  Object.entries(HARNESSES).map(([id, info]) => [id, info.label]),
) as Record<AgentKind, string>

/** `async`: driven over ACP; `sync`: CLI in a tmux PTY, streamed to xterm.js. */
export const AgentMode = z.enum(['async', 'sync'])
export type AgentMode = z.infer<typeof AgentMode>

export const AgentRunStatus = z.enum([
  'queued',
  'running',
  'waiting_input',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
])
export type AgentRunStatus = z.infer<typeof AgentRunStatus>

export const ACTIVE_RUN_STATUSES: readonly AgentRunStatus[] = ['queued', 'running', 'waiting_input']

/** Tokens consumed by a run, summed over its turns; the details are absent when unknown. */
export const TokenUsage = z.object({
  input: z.number().int(),
  output: z.number().int(),
  cacheRead: z.number().int().optional(),
  cacheWrite: z.number().int().optional(),
  thought: z.number().int().optional(),
})
export type TokenUsage = z.infer<typeof TokenUsage>

export const AgentRun = z.object({
  id: z.string(),
  projectId: z.string(),
  ticketId: TicketId,
  ticketTitle: z.string(),
  agent: AgentKind,
  mode: AgentMode,
  role: AgentRole,
  status: AgentRunStatus,
  /** Model requested at launch; empty: the harness's default. Absent for older runs. */
  model: z.string().optional(),
  /** Reasoning effort requested at launch; empty: the model's default. Absent for older runs. */
  effort: z.string().optional(),
  /** One-line summary of the result (or of the error). */
  result: z.string().optional(),
  sessionId: z.string().optional(),
  tmuxSession: z.string().optional(),
  workdir: z.string().optional(),
  costUsd: z.number().optional(),
  /** Absent when the harness reports no usage (sync runs, harnesses without `usage`). */
  tokens: TokenUsage.optional(),
  createdAt: z.string(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
})
export type AgentRun = z.infer<typeof AgentRun>

/** Model name as a harness takes it; empty: the default. */
export const ModelName = z
  .string()
  .trim()
  .max(100)
  .regex(/^[\w.:/@[\]-]*$/, 'modelNameInvalid')

export const StartRunBody = z.object({
  role: AgentRole,
  agent: AgentKind.optional(),
  mode: AgentMode.default('async'),
  /** Extra instruction added to the agent's prompt. */
  instructions: z.string().optional(),
  /** Model to use; absent or empty: the project's model of the profile, then the profile's, then the application's one. */
  model: ModelName.optional(),
  /**
   * Reasoning effort; absent or empty: the project's effort of the profile, then the profile's,
   * then the application's one.
   */
  effort: Effort.optional(),
})
export type StartRunBody = z.input<typeof StartRunBody>

/**
 * Moves a ticket to a column, launching the column's agent with these options. The current
 * column relaunches its agent; an agent still running on the ticket is stopped first.
 */
export const TransitionBody = z.object({
  to: ColumnId,
  /** Options of the agent of the column; `false` moves the ticket without launching it. */
  run: z.union([StartRunBody.omit({ role: true }), z.literal(false)]).optional(),
})
export type TransitionBody = z.input<typeof TransitionBody>

export const TransitionResult = z.object({
  ticket: Ticket,
  /** Agent launched by the transition. */
  run: AgentRun.optional(),
})
export type TransitionResult = z.infer<typeof TransitionResult>

export const RunEventKind = z.enum(['text', 'tool', 'mcp', 'user', 'status', 'error'])
export type RunEventKind = z.infer<typeof RunEventKind>

/** An entry of the thread of an async run. */
export const RunEvent = z.object({
  id: z.number(),
  runId: z.string(),
  kind: RunEventKind,
  text: z.string(),
  /** Tool name for `tool` and `mcp`. */
  tool: z.string().optional(),
  at: z.string(),
})
export type RunEvent = z.infer<typeof RunEvent>

export const QuestionOption = z.object({
  label: z.string(),
  description: z.string().optional(),
})
export type QuestionOption = z.infer<typeof QuestionOption>

/** Question asked by an agent (`AskUserQuestion` or `ask_user` tool). */
export const AgentQuestion = z.object({
  id: z.string(),
  runId: z.string(),
  projectId: z.string(),
  ticketId: TicketId,
  ticketTitle: z.string(),
  agent: AgentKind,
  role: AgentRole,
  question: z.string(),
  header: z.string().optional(),
  options: z.array(QuestionOption),
  multiSelect: z.boolean(),
  createdAt: z.string(),
  answer: z.string().optional(),
  answeredAt: z.string().optional(),
})
export type AgentQuestion = z.infer<typeof AgentQuestion>

export const AnswerQuestionBody = z.object({
  /** Chosen label(s) or free answer. */
  answer: z.union([z.string().min(1), z.array(z.string()).min(1)]),
  details: z.string().optional(),
})
export type AnswerQuestionBody = z.infer<typeof AnswerQuestionBody>

export const ReviewRemark = z.object({
  level: z.enum(['bloquant', 'suggestion', 'question']),
  file: z.string().optional(),
  text: z.string(),
})
export type ReviewRemark = z.infer<typeof ReviewRemark>

export const Review = z.object({
  runId: z.string(),
  projectId: z.string(),
  ticketId: TicketId,
  agent: AgentKind,
  summary: z.string(),
  remarks: z.array(ReviewRemark),
  createdAt: z.string(),
})
export type Review = z.infer<typeof Review>

export const SendInputBody = z.object({ text: z.string().min(1) })
export type SendInputBody = z.infer<typeof SendInputBody>
