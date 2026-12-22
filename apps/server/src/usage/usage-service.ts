import type { HarnessId, TokenUsage, UsageSource, UsageStats } from '@kanbrigade/shared'
import { and, eq, gte, lt, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { agentRuns, conversations, conversationUsage, projects } from '../db/schema.js'

const DAY_MS = 86_400_000
const DEFAULT_DAYS = 30
/** Beyond this span, empty days are only filled from the first day with data. */
const MAX_FILLED_DAYS = 366
const FINISHED = ['succeeded', 'failed', 'cancelled', 'interrupted']

export interface UsageFilter {
  from?: string
  to?: string
  projectId?: string
  /** Only the projects of this user. */
  owner?: string
  /** Minutes east of UTC. */
  tz?: number
}

/** Tokens as summed by SQL: null when no row reported the value. */
interface Sums {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
  thought: number | null
}

/** Running total of a group; a detail stays undefined while no row reported it. */
class Tally {
  input = 0
  output = 0
  cacheRead?: number
  cacheWrite?: number
  thought?: number
  costUsd = 0
  runs = 0

  add(sums: Sums, costUsd: number | null, runs = 0) {
    this.input += sums.input ?? 0
    this.output += sums.output ?? 0
    this.cacheRead = plus(this.cacheRead, sums.cacheRead)
    this.cacheWrite = plus(this.cacheWrite, sums.cacheWrite)
    this.thought = plus(this.thought, sums.thought)
    this.costUsd += costUsd ?? 0
    this.runs += runs
  }

  get tokens(): TokenUsage {
    return {
      input: this.input,
      output: this.output,
      ...(this.cacheRead !== undefined && { cacheRead: this.cacheRead }),
      ...(this.cacheWrite !== undefined && { cacheWrite: this.cacheWrite }),
      ...(this.thought !== undefined && { thought: this.thought }),
    }
  }

  get consumption() {
    return { tokens: this.tokens, costUsd: this.costUsd }
  }

  /** Sort key of the lists: cache tokens do not count. */
  get weight() {
    return this.input + this.output
  }
}

function plus(total: number | undefined, n: number | null): number | undefined {
  return n === null ? total : (total ?? 0) + n
}

/** Groups tallies by a key, in first-seen order. */
function group<K extends object>(): {
  of(key: string, init: K): Tally & K
  all(): (Tally & K)[]
} {
  const map = new Map<string, Tally & K>()
  return {
    of(key, init) {
      let tally = map.get(key)
      if (!tally) {
        tally = Object.assign(new Tally(), init)
        map.set(key, tally)
      }
      return tally
    },
    all: () => [...map.values()],
  }
}

const byWeight = (a: Tally, b: Tally) => b.weight - a.weight || b.costUsd - a.costUsd

const sumsOf = (
  input: SQL | ReturnType<typeof sql>,
  output: SQL,
  cacheRead: SQL,
  cacheWrite: SQL,
  thought: SQL,
) => ({
  input: sql<number | null>`sum(${input})`,
  output: sql<number | null>`sum(${output})`,
  cacheRead: sql<number | null>`sum(${cacheRead})`,
  cacheWrite: sql<number | null>`sum(${cacheWrite})`,
  thought: sql<number | null>`sum(${thought})`,
})

/** Local day (`YYYY-MM-DD`) of an ISO timestamp column, for a time zone offset in minutes. */
const dayOf = (column: SQL | ReturnType<typeof sql>, tz: number) =>
  sql<string>`strftime('%Y-%m-%d', ${column}, ${`${tz} minutes`})`

const isoDay = (ms: number, tz: number) => new Date(ms + tz * 60_000).toISOString().slice(0, 10)

/** Token and cost statistics of the runs and the chat, aggregated in SQL. */
export class UsageService {
  constructor(private readonly db: Db) {}

  /** Number of runs of each project owner since the start, as the usage page counts them. */
  runCountsByOwner(): Map<string, number> {
    const rows = this.db
      .select({ userId: projects.userId, runs: sql<number>`count(*)` })
      .from(agentRuns)
      .innerJoin(projects, eq(agentRuns.projectId, projects.id))
      .groupBy(projects.userId)
      .all()
    return new Map(rows.map((r) => [r.userId, r.runs]))
  }

  stats(filter: UsageFilter = {}): UsageStats {
    const tz = filter.tz ?? 0
    const to = filter.to ? new Date(filter.to).toISOString() : undefined
    const from = new Date(filter.from ?? Date.now() - DEFAULT_DAYS * DAY_MS).toISOString()
    const { projectId, owner } = filter

    const runDate = sql`coalesce(${agentRuns.startedAt}, ${agentRuns.createdAt})`
    const range = (column: SQL | ReturnType<typeof sql>, project: SQL | undefined) =>
      and(
        gte(column, from),
        to ? lt(column, to) : undefined,
        projectId ? project : undefined,
        owner === undefined ? undefined : eq(projects.userId, owner),
      )

    // Runs: one row per day, project, ticket, profile, harness and model.
    const runDay = dayOf(runDate, tz)
    const runRows = this.db
      .select({
        day: runDay,
        projectId: agentRuns.projectId,
        projectName: projects.name,
        ticketId: agentRuns.ticketId,
        ticketTitle: sql<string>`max(${agentRuns.ticketTitle})`,
        role: agentRuns.role,
        agent: agentRuns.agent,
        model: sql<string>`coalesce(${agentRuns.model}, '')`,
        runs: sql<number>`count(*)`,
        withoutUsage: sql<number>`sum(${agentRuns.status} in (${sql.join(
          FINISHED.map((s) => sql`${s}`),
          sql`, `,
        )}) and ${agentRuns.inputTokens} is null and ${agentRuns.outputTokens} is null)`,
        costUsd: sql<number | null>`sum(${agentRuns.costUsd})`,
        ...sumsOf(
          sql`${agentRuns.inputTokens}`,
          sql`${agentRuns.outputTokens}`,
          sql`${agentRuns.cacheReadTokens}`,
          sql`${agentRuns.cacheWriteTokens}`,
          sql`${agentRuns.thoughtTokens}`,
        ),
      })
      .from(agentRuns)
      .innerJoin(projects, eq(projects.id, agentRuns.projectId))
      .where(range(runDate, eq(agentRuns.projectId, projectId ?? '')))
      .groupBy(
        runDay,
        agentRuns.projectId,
        agentRuns.ticketId,
        agentRuns.role,
        agentRuns.agent,
        sql`coalesce(${agentRuns.model}, '')`,
      )
      .all()

    // Chat tokens: one row per day, project, harness and model.
    const chatDay = dayOf(sql`${conversationUsage.at}`, tz)
    const chatRows = this.db
      .select({
        day: chatDay,
        projectId: conversationUsage.projectId,
        projectName: projects.name,
        agent: conversationUsage.agent,
        model: conversationUsage.model,
        ...sumsOf(
          sql`${conversationUsage.inputTokens}`,
          sql`${conversationUsage.outputTokens}`,
          sql`${conversationUsage.cacheReadTokens}`,
          sql`${conversationUsage.cacheWriteTokens}`,
          sql`${conversationUsage.thoughtTokens}`,
        ),
      })
      .from(conversationUsage)
      .innerJoin(projects, eq(projects.id, conversationUsage.projectId))
      .where(range(sql`${conversationUsage.at}`, eq(conversationUsage.projectId, projectId ?? '')))
      .groupBy(
        chatDay,
        conversationUsage.projectId,
        conversationUsage.agent,
        conversationUsage.model,
      )
      .all()

    // Chat cost: only known for a whole conversation, filed under its last activity.
    const costDay = dayOf(sql`${conversations.updatedAt}`, tz)
    const costRows = this.db
      .select({
        day: costDay,
        projectId: conversations.projectId,
        projectName: projects.name,
        agent: conversations.agent,
        model: conversations.model,
        costUsd: sql<number | null>`sum(${conversations.costUsd})`,
      })
      .from(conversations)
      .innerJoin(projects, eq(projects.id, conversations.projectId))
      .where(
        and(
          range(sql`${conversations.updatedAt}`, eq(conversations.projectId, projectId ?? '')),
          sql`${conversations.costUsd} is not null`,
        ),
      )
      .groupBy(costDay, conversations.projectId, conversations.agent, conversations.model)
      .all()

    const none: Sums = {
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
      thought: null,
    }
    const totals = new Tally()
    let runsWithoutUsage = 0
    const days = group<{ day: string }>()
    const sources = { run: new Tally(), chat: new Tally() } satisfies Record<UsageSource, Tally>
    const perProject = group<{ projectId: string; name: string }>()
    const perProfile = group<{ source: UsageSource; profile: string }>()
    const perModel = group<{ agent: HarnessId; model: string }>()
    const perTicket = group<{ projectId: string; ticketId: number; ticketTitle: string }>()

    for (const r of runRows) {
      runsWithoutUsage += r.withoutUsage ?? 0
      const targets = [
        totals,
        days.of(r.day, { day: r.day }),
        sources.run,
        perProject.of(r.projectId, { projectId: r.projectId, name: r.projectName }),
        perProfile.of(`run:${r.role}`, { source: 'run', profile: r.role }),
        perModel.of(`${r.agent}:${r.model}`, { agent: r.agent, model: r.model }),
        // An automation may run without a ticket.
        ...(r.ticketId
          ? [
              perTicket.of(`${r.projectId}:${r.ticketId}`, {
                projectId: r.projectId,
                ticketId: r.ticketId,
                ticketTitle: r.ticketTitle,
              }),
            ]
          : []),
      ]
      for (const t of targets) t.add(r, r.costUsd, r.runs)
    }

    const addChat = (
      r: { day: string; projectId: string; projectName: string; agent: HarnessId; model: string },
      sums: Sums,
      costUsd: number | null,
    ) => {
      const targets = [
        totals,
        days.of(r.day, { day: r.day }),
        sources.chat,
        perProject.of(r.projectId, { projectId: r.projectId, name: r.projectName }),
        perProfile.of('chat', { source: 'chat', profile: 'chat' }),
        perModel.of(`${r.agent}:${r.model}`, { agent: r.agent, model: r.model }),
      ]
      for (const t of targets) t.add(sums, costUsd)
    }
    for (const r of chatRows) addChat(r, r, null)
    for (const r of costRows) addChat(r, none, r.costUsd)

    const dayMap = new Map(days.all().map((d) => [d.day, d]))
    return {
      from,
      to,
      totals: { ...totals.consumption, runs: totals.runs, runsWithoutUsage },
      byDay: this.#fillDays(dayMap, from, to, tz),
      bySource: (['run', 'chat'] as const).map((source) => ({
        source,
        ...sources[source].consumption,
        runs: sources[source].runs,
      })),
      byProject: perProject
        .all()
        .sort(byWeight)
        .map((t) => ({ projectId: t.projectId, name: t.name, ...t.consumption, runs: t.runs })),
      byProfile: perProfile
        .all()
        .sort(byWeight)
        .map((t) => ({ source: t.source, profile: t.profile, ...t.consumption, runs: t.runs })),
      byModel: perModel
        .all()
        .sort(byWeight)
        .map((t) => ({ agent: t.agent, model: t.model, ...t.consumption })),
      topTickets: perTicket
        .all()
        .sort(byWeight)
        .slice(0, 10)
        .map((t) => ({
          projectId: t.projectId,
          ticketId: t.ticketId,
          ticketTitle: t.ticketTitle,
          ...t.consumption,
          runs: t.runs,
        })),
    }
  }

  /** One entry per day of the period, empty days included. */
  #fillDays(
    found: Map<string, Tally & { day: string }>,
    from: string,
    to: string | undefined,
    tz: number,
  ): UsageStats['byDay'] {
    const end = isoDay(to ? new Date(to).getTime() - 1 : Date.now(), tz)
    let start = isoDay(new Date(from).getTime(), tz)
    if ((Date.parse(end) - Date.parse(start)) / DAY_MS > MAX_FILLED_DAYS) {
      const first = [...found.keys()].sort()[0]
      if (!first) return []
      start = first
    }
    const out: UsageStats['byDay'] = []
    for (let ms = Date.parse(start); ms <= Date.parse(end); ms += DAY_MS) {
      const day = new Date(ms).toISOString().slice(0, 10)
      out.push({ day, ...(found.get(day) ?? new Tally()).consumption })
    }
    return out
  }
}
