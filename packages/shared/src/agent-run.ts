import { z } from 'zod'
import { AgentRole, ColumnId } from './column.js'
import { HARNESSES, HarnessId } from './harness.js'
import { Ticket, TicketId } from './ticket.js'

/** L'agent d'une exécution est le harnais qui la pilote. */
export const AgentKind = HarnessId
export type AgentKind = HarnessId

export const AGENT_LABELS = Object.fromEntries(
  Object.entries(HARNESSES).map(([id, info]) => [id, info.label]),
) as Record<AgentKind, string>

/** `async` : piloté par ACP ; `sync` : CLI dans un PTY tmux, diffusé vers xterm.js. */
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

export const AgentRun = z.object({
  id: z.string(),
  projectId: z.string(),
  ticketId: TicketId,
  ticketTitle: z.string(),
  agent: AgentKind,
  mode: AgentMode,
  role: AgentRole,
  status: AgentRunStatus,
  /** Modèle demandé au lancement ; vide : le défaut du harnais. Absent pour les anciennes exécutions. */
  model: z.string().optional(),
  /** Résumé d'une ligne du résultat (ou de l'erreur). */
  result: z.string().optional(),
  sessionId: z.string().optional(),
  tmuxSession: z.string().optional(),
  workdir: z.string().optional(),
  costUsd: z.number().optional(),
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
  .regex(/^[\w.:/@[\]-]*$/, 'Nom de modèle invalide')

export const StartRunBody = z.object({
  role: AgentRole,
  agent: AgentKind.optional(),
  mode: AgentMode.default('async'),
  /** Consigne supplémentaire ajoutée au prompt de l'agent. */
  instructions: z.string().optional(),
  /** Modèle à utiliser ; absent ou vide : modèle de l'étape du projet, puis celui de l'application. */
  model: ModelName.optional(),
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

/** Une entrée du fil d'une exécution asynchrone. */
export const RunEvent = z.object({
  id: z.number(),
  runId: z.string(),
  kind: RunEventKind,
  text: z.string(),
  /** Nom de l'outil pour `tool` et `mcp`. */
  tool: z.string().optional(),
  at: z.string(),
})
export type RunEvent = z.infer<typeof RunEvent>

export const QuestionOption = z.object({
  label: z.string(),
  description: z.string().optional(),
})
export type QuestionOption = z.infer<typeof QuestionOption>

/** Question posée par un agent (outil `AskUserQuestion` ou `ask_user`). */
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
  /** Libellé(s) choisi(s) ou réponse libre. */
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
