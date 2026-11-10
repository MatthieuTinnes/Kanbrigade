import { z } from 'zod'
import { AgentKind, TokenUsage } from './agent-run.js'
import { TicketId } from './ticket.js'

/** Filters of the usage screen; the period defaults to the last 30 days. */
export const UsageQuery = z.object({
  /** Start of the period (ISO date-time, inclusive). */
  from: z.string().datetime({ offset: true }).optional(),
  /** End of the period (ISO date-time, exclusive); absent: now. */
  to: z.string().datetime({ offset: true }).optional(),
  projectId: z.string().optional(),
  /** Offset of the user's time zone from UTC, in minutes (east positive), to group by day. */
  tz: z.coerce.number().int().min(-840).max(840).default(0),
})
export type UsageQuery = z.input<typeof UsageQuery>

/** What a group of runs or chat turns consumed. */
const Consumption = z.object({
  /** The details the harness did not report are absent. */
  tokens: TokenUsage,
  costUsd: z.number(),
})

export const UsageSource = z.enum(['run', 'chat'])
export type UsageSource = z.infer<typeof UsageSource>

export const UsageStats = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  totals: Consumption.extend({
    runs: z.number().int(),
    /** Finished runs with no known tokens (sync mode, harness without `usage`). */
    runsWithoutUsage: z.number().int(),
  }),
  byDay: z.array(Consumption.extend({ day: z.string() })),
  bySource: z.array(Consumption.extend({ source: UsageSource, runs: z.number().int() })),
  byProject: z.array(
    Consumption.extend({ projectId: z.string(), name: z.string(), runs: z.number().int() }),
  ),
  /** By agent profile of the runs (its id); the chat is one entry of its own. */
  byProfile: z.array(
    Consumption.extend({ source: UsageSource, profile: z.string(), runs: z.number().int() }),
  ),
  /** By harness and model; an empty model is the harness's default. */
  byModel: z.array(Consumption.extend({ agent: AgentKind, model: z.string() })),
  topTickets: z.array(
    Consumption.extend({
      projectId: z.string(),
      ticketId: TicketId,
      ticketTitle: z.string(),
      runs: z.number().int(),
    }),
  ),
})
export type UsageStats = z.infer<typeof UsageStats>
