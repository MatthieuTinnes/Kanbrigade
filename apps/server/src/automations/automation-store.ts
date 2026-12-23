import {
  AutomationInput,
  AutomationSettings,
  FINAL_EXECUTION_STATES,
  isExecutionOver,
  JOURNAL_LINES,
  type AutomationExecution,
  type AutomationExecutionDetail,
  type ErrorInfo,
  type ExecutionState,
  type ExecutionStepCode,
  type JournalEntry,
  type JournalOutcome,
} from '@kanbrigade/shared'
import { and, asc, desc, eq, gte, lt, ne, notInArray, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import {
  automationExecutions,
  automationJournal,
  automations,
  automationSeen,
  projects,
} from '../db/schema.js'
import { notFound } from '../lib/http-error.js'
import { shortId } from '../lib/ids.js'
import { targetKey, type AutomationEvent } from './event.js'
import type { ExecutionData } from './execution.js'

type AutomationRow = typeof automations.$inferSelect
type ExecutionRow = typeof automationExecutions.$inferSelect

/** A stored automation; its rule has the defaults of the options added since it was saved. */
export type StoredAutomation = AutomationRow
export type Execution = ExecutionRow
export type JournalRow = typeof automationJournal.$inferSelect

const timestamp = () => new Date().toISOString()

/** An execution whose rule and results have today's shape. */
const toExecution = (row: ExecutionRow): Execution => ({
  ...row,
  rule: AutomationInput.parse(row.rule),
})

/** Midnight of the server's current day: the daily limits start again from there. */
function startOfDay(): string {
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  return day.toISOString()
}

/** The automations, their executions and their journal in the database. */
export class AutomationStore {
  constructor(private readonly db: Db) {}

  #count(table: typeof automationExecutions | typeof automationJournal, where?: SQL): number {
    const row = this.db
      .select({ n: sql<number>`count(*)` })
      .from(table)
      .where(where)
      .get()
    return row!.n
  }

  // ── Project ──────────────────────────────────────────────────────────────

  settings(projectId: string): AutomationSettings {
    const row = this.db
      .select({ settings: projects.automationSettings })
      .from(projects)
      .where(eq(projects.id, projectId))
      .get()
    if (!row) throw notFound('projectNotFound')
    return AutomationSettings.parse(row.settings)
  }

  saveSettings(projectId: string, settings: AutomationSettings) {
    this.db
      .update(projects)
      .set({ automationSettings: settings })
      .where(eq(projects.id, projectId))
      .run()
  }

  // ── Automations ──────────────────────────────────────────────────────────

  list(projectId?: string): StoredAutomation[] {
    return this.db
      .select()
      .from(automations)
      .where(projectId ? eq(automations.projectId, projectId) : undefined)
      .orderBy(asc(automations.createdAt), asc(sql`${automations}.rowid`))
      .all()
      .map((row) => ({ ...row, rule: AutomationInput.parse(row.rule) }))
  }

  find(projectId: string, id: string): StoredAutomation | undefined {
    return this.list(projectId).find((a) => a.id === id)
  }

  get(projectId: string, id: string): StoredAutomation {
    const found = this.find(projectId, id)
    if (!found) throw notFound('automationNotFound')
    return found
  }

  create(projectId: string, rule: AutomationInput, id = shortId()): StoredAutomation {
    this.db.insert(automations).values({ id, projectId, rule, armedAt: timestamp() }).run()
    return this.get(projectId, id)
  }

  update(id: string, patch: Partial<Pick<AutomationRow, 'rule' | 'primed' | 'readAt'>>) {
    const changed = patch.rule && { updatedAt: timestamp() }
    this.db
      .update(automations)
      .set({ ...patch, ...changed })
      .where(eq(automations.id, id))
      .run()
  }

  /** Only what comes from now on counts; what was handled stays handled. */
  arm(id: string) {
    this.db
      .update(automations)
      .set({ armedAt: timestamp(), primed: false, readAt: null })
      .where(eq(automations.id, id))
      .run()
  }

  delete(id: string) {
    this.db.delete(automations).where(eq(automations.id, id)).run()
  }

  // ── Events seen ──────────────────────────────────────────────────────────

  seen(automationId: string, key: string): boolean {
    const where = and(eq(automationSeen.automationId, automationId), eq(automationSeen.key, key))
    return this.db.select().from(automationSeen).where(where).get() !== undefined
  }

  seenPrefix(automationId: string, prefix: string): boolean {
    const start = sql`substr(${automationSeen.key}, 1, ${prefix.length}) = ${prefix}`
    const where = and(eq(automationSeen.automationId, automationId), start)
    return this.db.select().from(automationSeen).where(where).limit(1).get() !== undefined
  }

  markSeen(automationId: string, key: string) {
    this.db.insert(automationSeen).values({ automationId, key }).onConflictDoNothing().run()
  }

  /** Comments and dates are told by their time once they are old: their keys can go. */
  forgetSeen(before: string) {
    const passing = sql`(${automationSeen.key} like 'comment:%' or ${automationSeen.key} like 'schedule:%')`
    this.db
      .delete(automationSeen)
      .where(and(passing, lt(automationSeen.at, before)))
      .run()
  }

  // ── Executions ───────────────────────────────────────────────────────────

  addExecution(
    automation: Pick<StoredAutomation, 'id' | 'projectId' | 'rule'>,
    event: AutomationEvent,
    manual: boolean,
    data: Partial<ExecutionData> = {},
  ): Execution {
    const id = shortId()
    this.db
      .insert(automationExecutions)
      .values({
        id,
        projectId: automation.projectId,
        automationId: automation.id,
        rule: automation.rule,
        event,
        target: targetKey(event.target) ?? null,
        state: 'waiting',
        manual,
        data: {
          headSha: event.pr?.headSha,
          ...data,
          steps: [{ code: 'created', at: timestamp() }],
        },
      })
      .run()
    return this.execution(id)
  }

  findExecution(id: string): Execution | undefined {
    const row = this.db
      .select()
      .from(automationExecutions)
      .where(eq(automationExecutions.id, id))
      .get()
    return row && toExecution(row)
  }

  execution(id: string, projectId?: string): Execution {
    const found = this.findExecution(id)
    if (!found || (projectId && found.projectId !== projectId)) throw notFound('executionNotFound')
    return found
  }

  /** The latest executions first, and every one still open. */
  executions(filter: { projectId: string; automationId?: string }, limit = 100): Execution[] {
    const where = and(
      eq(automationExecutions.projectId, filter.projectId),
      filter.automationId ? eq(automationExecutions.automationId, filter.automationId) : undefined,
    )
    const latest = this.db
      .select()
      .from(automationExecutions)
      .where(where)
      .orderBy(desc(automationExecutions.createdAt), desc(sql`${automationExecutions}.rowid`))
      .limit(limit)
      .all()
    const known = new Set(latest.map((e) => e.id))
    const open = this.open(filter.projectId).filter(
      (e) => !known.has(e.id) && (!filter.automationId || e.automationId === filter.automationId),
    )
    return [...latest.map(toExecution), ...open.reverse()]
  }

  /** Executions not over, oldest first: their order in the queue of their target. */
  open(projectId?: string): Execution[] {
    return this.db
      .select()
      .from(automationExecutions)
      .where(
        and(
          notInArray(automationExecutions.state, [...FINAL_EXECUTION_STATES]),
          projectId ? eq(automationExecutions.projectId, projectId) : undefined,
        ),
      )
      .orderBy(asc(automationExecutions.createdAt), asc(sql`${automationExecutions}.rowid`))
      .all()
      .map(toExecution)
  }

  /**
   * Previous executions of an automation on a target, the latest first; the abandoned ones did
   * nothing and do not count.
   */
  attempts(automationId: string, target: string): Execution[] {
    return this.db
      .select()
      .from(automationExecutions)
      .where(
        and(
          eq(automationExecutions.automationId, automationId),
          eq(automationExecutions.target, target),
          ne(automationExecutions.state, 'abandoned'),
        ),
      )
      .orderBy(desc(automationExecutions.createdAt), desc(sql`${automationExecutions}.rowid`))
      .limit(50)
      .all()
  }

  latest(automationId: string): Execution | undefined {
    return this.db
      .select()
      .from(automationExecutions)
      .where(eq(automationExecutions.automationId, automationId))
      .orderBy(desc(automationExecutions.createdAt), desc(sql`${automationExecutions}.rowid`))
      .limit(1)
      .get()
  }

  /** Executions of the day, those launched by hand aside. */
  countToday(automationId: string): number {
    return this.#count(
      automationExecutions,
      and(
        eq(automationExecutions.automationId, automationId),
        eq(automationExecutions.manual, false),
        gte(automationExecutions.createdAt, startOfDay()),
      ),
    )
  }

  handled(automationId: string, key: string): boolean {
    const sameKey = sql`json_extract(${automationExecutions.event}, '$.key') = ${key}`
    const where = and(eq(automationExecutions.automationId, automationId), sameKey)
    return this.#count(automationExecutions, where) > 0
  }

  /** A pull request opened by an execution, without a ticket. */
  openedPr(projectId: string, url: string): boolean {
    const sameUrl = sql`json_extract(${automationExecutions.data}, '$.prUrl') = ${url}`
    const where = and(eq(automationExecutions.projectId, projectId), sameUrl)
    return this.#count(automationExecutions, where) > 0
  }

  /** The execution that merged a pull request. */
  mergeOf(projectId: string, url: string): Execution | undefined {
    const where = and(
      eq(automationExecutions.projectId, projectId),
      eq(automationExecutions.state, 'done'),
      sql`json_extract(${automationExecutions.data}, '$.prUrl') = ${url}`,
      sql`json_extract(${automationExecutions.rule}, '$.actions[0].type') = 'merge'`,
    )
    const row = this.db.select().from(automationExecutions).where(where).get()
    return row && toExecution(row)
  }

  /**
   * Moves an execution on: its state, a step of its history and its results. The reason is the
   * one of the new state: a state without one clears it.
   */
  updateExecution(
    id: string,
    patch: {
      state?: ExecutionState
      reason?: ErrorInfo
      step?: { code: ExecutionStepCode; params?: Record<string, string | number> }
      runId?: string
      data?: Partial<Omit<ExecutionData, 'steps' | 'reason'>>
    },
  ): Execution {
    const current = this.execution(id)
    const at = timestamp()
    const state = patch.state ?? current.state
    this.db
      .update(automationExecutions)
      .set({
        state,
        runId: patch.runId ?? current.runId,
        data: {
          ...current.data,
          ...patch.data,
          reason: patch.reason,
          steps: patch.step ? [...current.data.steps, { ...patch.step, at }] : current.data.steps,
        },
        updatedAt: at,
        finishedAt: isExecutionOver(state) ? (current.finishedAt ?? at) : null,
      })
      .where(eq(automationExecutions.id, id))
      .run()
    return this.execution(id)
  }

  // ── Journal ──────────────────────────────────────────────────────────────

  addEntry(
    automation: Pick<StoredAutomation, 'id' | 'projectId' | 'rule'>,
    event: AutomationEvent,
    outcome: JournalOutcome,
    details: {
      executionId?: string
      reason?: ErrorInfo
      params?: Record<string, string | number>
    } = {},
  ): JournalRow {
    const { projectId } = automation
    const row = this.db
      .insert(automationJournal)
      .values({
        projectId,
        automationId: automation.id,
        automationName: automation.rule.name,
        event,
        outcome,
        ...details,
      })
      .returning()
      .get()
    const kept = this.db
      .select({ id: automationJournal.id })
      .from(automationJournal)
      .where(eq(automationJournal.projectId, projectId))
      .orderBy(desc(automationJournal.id))
      .limit(1)
      .offset(JOURNAL_LINES)
    this.db
      .delete(automationJournal)
      .where(
        and(
          eq(automationJournal.projectId, projectId),
          sql`${automationJournal.id} <= coalesce((${kept}), 0)`,
        ),
      )
      .run()
    return row
  }

  entry(projectId: string, id: number): JournalRow {
    const row = this.db
      .select()
      .from(automationJournal)
      .where(and(eq(automationJournal.projectId, projectId), eq(automationJournal.id, id)))
      .get()
    if (!row) throw notFound('journalEntryNotFound')
    return row
  }

  /** The event of the line was launched by hand. */
  linkEntry(id: number, executionId: string) {
    this.db.update(automationJournal).set({ executionId }).where(eq(automationJournal.id, id)).run()
  }

  journal(projectId: string, limit = JOURNAL_LINES): JournalEntry[] {
    const known = new Set(this.list(projectId).map((a) => a.id))
    return this.db
      .select()
      .from(automationJournal)
      .where(eq(automationJournal.projectId, projectId))
      .orderBy(desc(automationJournal.id))
      .limit(limit)
      .all()
      .map((row) => this.entryView(row, known.has(row.automationId)))
  }

  /** The automation set aside an event of this outcome today already. */
  loggedToday(automationId: string, outcome: JournalOutcome): boolean {
    const where = and(
      eq(automationJournal.automationId, automationId),
      eq(automationJournal.outcome, outcome),
      gte(automationJournal.at, startOfDay()),
    )
    return this.#count(automationJournal, where) > 0
  }

  // ── Views ────────────────────────────────────────────────────────────────

  entryView(row: JournalRow, automationKept: boolean): JournalEntry {
    const execution = row.executionId ? this.findExecution(row.executionId) : undefined
    return {
      id: row.id,
      projectId: row.projectId,
      automationId: row.automationId,
      automationName: row.automationName,
      execution: execution && {
        id: execution.id,
        state: execution.state,
        reason: execution.data.reason,
      },
      title: row.event.title,
      url: row.event.url,
      outcome: row.outcome,
      reason: row.reason ?? undefined,
      params: row.params,
      launchable: automationKept && !row.executionId,
      at: row.at,
    }
  }
}

export function executionView({ rule, event, data, ...row }: Execution): AutomationExecution {
  const [action] = rule.actions
  return {
    id: row.id,
    projectId: row.projectId,
    automationId: row.automationId,
    automationName: rule.name,
    trigger: rule.trigger.type,
    action: action.type,
    output: action.type === 'agent' ? action.output : undefined,
    ticketMode: rule.ticket.mode,
    title: event.title,
    url: event.url,
    target: event.target,
    external: !event.trusted,
    trustExternal: rule.trustExternal,
    manual: row.manual,
    state: row.state,
    reason: data.reason,
    headSha: data.headSha,
    runId: row.runId ?? undefined,
    ticketId: data.ticketId,
    tickets: data.tickets ?? [],
    prUrl: data.prUrl,
    outdated: data.outdated ?? false,
    steps: data.steps,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    finishedAt: row.finishedAt ?? undefined,
  }
}

export function executionDetail(
  execution: Execution,
  report: string | undefined,
): AutomationExecutionDetail {
  const [action] = execution.rule.actions
  return {
    ...executionView(execution),
    variables: execution.event.variables,
    instructions: action.type === 'merge' ? '' : action.instructions,
    report,
  }
}
