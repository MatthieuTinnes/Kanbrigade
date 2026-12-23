import {
  actionProblem,
  AutomationAction,
  automationProfile,
  AutomationTrigger,
  columnAgentName,
  findProfile,
  MAIN_BRANCH_TOKEN,
  outputProblem,
  profileNeed,
  profileProblem,
  startsAgent,
  ticketColumnProblem,
  ticketModeProblem,
  triggerRefusal,
  triggerSpec,
  type ActionType,
  type AgentOutput,
  type AgentProfile,
  type Automation,
  type AutomationContext,
  type AutomationExecution,
  type AutomationInput,
  type AutomationStatus,
  type AutomationTarget,
  type ErrorInfo,
  type ExecutionState,
  type ExecutionStep,
  type JournalEntry,
  type TriggerType,
} from '@kanbrigade/shared'
import { currentLocale, t } from '@/i18n'
import { errorText } from './errors'
import { columnTitle, roleName } from './labels'

export interface FormContext extends AutomationContext {
  autoRun: boolean
}

// ── Form ───────────────────────────────────────────────────────────────────

/** Profile taken when the chosen one cannot do the work. */
const USUAL_PROFILES = { report: 'analyst', review: 'pr-review', newPr: 'dev', push: 'dev' }
const OUTPUTS: readonly AgentOutput[] = ['context', 'push', 'newPr', 'report']

/** Why an option of a field cannot be chosen with the rest of the form; undefined if it can. */
export function optionProblem(
  rule: AutomationInput,
  key: string,
  option: string,
  ctx: FormContext,
): ErrorInfo | undefined {
  const { trigger } = rule
  const trusted = triggerSpec(trigger.type).trusted(trigger)
  if (key === 'output') {
    const impossible = outputProblem(trigger, option as AgentOutput, ctx.forge)
    if (impossible || trusted || option === 'report') return impossible
    return triggerRefusal(trigger, { code: 'automationUntrustedWrite' })
  }
  if (key === 'approval' && !trusted && option !== 'always') {
    return triggerRefusal(trigger, { code: 'automationUntrustedMerge' })
  }
  return undefined
}

/** Profiles that can do what the action expects. */
export function fittingProfiles(rule: AutomationInput, ctx: FormContext): AgentProfile[] {
  const { trigger } = rule
  const [action] = rule.actions
  if (action.type === 'merge') return []
  const trusted = triggerSpec(trigger.type).trusted(trigger)
  const need = profileNeed(action)
  // A result the event does not allow has its own message: the profiles are not the matter.
  const writes = need === 'newPr' || need === 'push'
  return ctx.profiles.filter((p) => !profileProblem(p, need, writes || trusted))
}

/**
 * The form after its trigger, action, result or ticket changed: what no longer goes together takes
 * the closest choice that does. A setting only the authors forbid is left as it is, and explained:
 * filling them in may be what the user wants.
 */
export function repair(rule: AutomationInput, ctx: FormContext): AutomationInput {
  const { trigger } = rule
  let [action] = rule.actions
  let { ticket } = rule
  if (actionProblem(trigger, action.type)) action = AutomationAction.parse({ type: 'agent' })
  if (action.type === 'agent' && outputProblem(trigger, action.output, ctx.forge)) {
    const wrote = action.output !== 'report'
    const output = wrote
      ? OUTPUTS.find((o) => !outputProblem(trigger, o, ctx.forge))!
      : ('report' as const)
    action = { ...action, output }
  }
  if (ticketModeProblem(action, ticket.mode)) ticket = { ...ticket, mode: 'none' }
  if (ticket.mode !== 'none') {
    const { trusted: isTrusted, alwaysExternal } = triggerSpec(trigger.type)
    const trusted = isTrusted(trigger)
    const fits = (column: string) =>
      !ticketColumnProblem(ctx.workflow, column, ticket.mode, trusted)
    // Nothing to fill in would make the column fit.
    const stuck = ticket.mode === 'agent' || alwaysExternal
    if (!ticket.column || (stuck && !fits(ticket.column))) {
      ticket = { ...ticket, column: ctx.workflow.columns.find((c) => fits(c.id))?.id ?? '' }
    }
  }
  const next: AutomationInput = { ...rule, actions: [action], ticket }
  if (action.type !== 'merge' && ticket.mode !== 'create') {
    const fitting = fittingProfiles(next, ctx)
    const { profile } = action
    if (fitting.length && !fitting.some((p) => p.id === profile)) {
      const usual = USUAL_PROFILES[profileNeed(action)]
      const best = fitting.find((p) => p.id === usual) ?? fitting[0]!
      return { ...next, actions: [{ ...action, profile: best.id }] }
    }
  }
  return next
}

/** Filters that mean the same in several triggers: kept when the trigger changes. */
const SHARED_FILTERS = [
  ...['authors', 'excludeAuthors', 'labels', 'branches', 'sourceBranches'],
  ...['excludeSourceBranches', 'files', 'levels', 'ticketPrs'],
]

export function withTrigger(
  trigger: AutomationTrigger,
  type: TriggerType,
  defaults: { timezone: string; account?: string },
): AutomationTrigger {
  const kept = Object.fromEntries(
    Object.entries(trigger).filter(([key]) => SHARED_FILTERS.includes(key)),
  )
  return AutomationTrigger.parse({
    ...kept,
    type,
    ...(type === 'schedule' && { timezone: defaults.timezone }),
    ...(type === 'comment' && defaults.account && { accounts: [defaults.account] }),
  })
}

/** Another action, with the instructions already written. */
export function withAction(action: AutomationAction, type: ActionType): AutomationAction {
  const instructions = action.type === 'merge' ? '' : action.instructions
  return AutomationAction.parse({ type, instructions })
}

/** The push goes to a branch a bot keeps up to date: it may stop. */
export function pushesToBots(rule: AutomationInput): boolean {
  const { trigger } = rule
  const [action] = rule.actions
  if (action.type !== 'agent' || action.output !== 'push' || rule.ticket.mode === 'create') {
    return false
  }
  if (trigger.type !== 'pullRequest' && trigger.type !== 'ci') return false
  return (
    trigger.levels.length > 0 ||
    trigger.authors.some((author) => author.toLowerCase().endsWith('[bot]')) ||
    trigger.sourceBranches.some((branch) => /^(dependabot|renovate)\//.test(branch))
  )
}

/** Label of an entry of a list: the reserved ones say what they stand for. */
export function entryLabel(entry: string): string {
  if (entry === MAIN_BRANCH_TOKEN) return t('automations.tokens.mainBranch')
  return entry
}

// ── Summary ────────────────────────────────────────────────────────────────

const nameList = (names: readonly string[]) =>
  new Intl.ListFormat(currentLocale(), { type: 'disjunction' }).format(names.map(entryLabel))

/** " by alice", or nothing without a filter on the authors. */
function by(authors: readonly string[]): string {
  if (!authors.length) return ''
  return t('automations.sentence.by', { names: nameList(authors) })
}

/** Inside a sentence, French writes the days in lower case. */
function weekdayName(weekday: number): string {
  const name = t(`automations.options.weekday.${weekday}`)
  return currentLocale() === 'fr' ? name.toLowerCase() : name
}

const filled = (...lists: readonly unknown[][]) => lists.filter((list) => list.length).length

/** Filters filled in that the sentence does not name. */
function otherFilters(trigger: AutomationTrigger): number {
  if (trigger.type === 'issue') return filled(trigger.labels, trigger.excludeAuthors)
  if (trigger.type === 'feed') return filled(trigger.excludeKeywords)
  if (trigger.type !== 'pullRequest' && trigger.type !== 'ci') return 0
  const { labels, sourceBranches, excludeSourceBranches, files, levels, excludeAuthors } = trigger
  // The main branch alone is the usual target: not worth a mention.
  const branches = trigger.branches.filter((branch) => branch !== MAIN_BRANCH_TOKEN)
  return filled(
    labels,
    branches,
    sourceBranches,
    excludeSourceBranches,
    files,
    levels,
    excludeAuthors,
  )
}

function whenText(trigger: AutomationTrigger): string {
  switch (trigger.type) {
    case 'schedule':
      return t(`automations.sentence.schedule.${trigger.frequency}`, {
        time: trigger.time,
        weekday: weekdayName(trigger.weekday),
        day: trigger.day,
        cron: trigger.cron || '…',
      })
    case 'issue':
      return t(`automations.sentence.issue.${trigger.moment}`, {
        by: by(trigger.authors),
        label: trigger.label || '…',
      })
    case 'pullRequest':
      return t(`automations.sentence.pullRequest.${trigger.moment}`, { by: by(trigger.authors) })
    case 'ci':
      return t(`automations.sentence.ci.${trigger.result}`, { by: by(trigger.authors) })
    case 'comment':
      return t(`automations.sentence.comment.${trigger.on}`, {
        names: trigger.accounts.length ? nameList(trigger.accounts) : '…',
        word: trigger.word || '…',
      })
    case 'feed':
      return t('automations.sentence.feed', {
        about: trigger.keywords.length
          ? t('automations.sentence.about', { words: nameList(trigger.keywords) })
          : '',
        site: URL.canParse(trigger.url) ? new URL(trigger.url).hostname : '…',
      })
  }
}

/** What the automation does, in one sentence: shown while the form is filled in. */
export function summary(rule: AutomationInput, ctx: FormContext): string {
  const { trigger, ticket } = rule
  const [action] = rule.actions
  const others = otherFilters(trigger)
  const when =
    whenText(trigger) + (others ? ` ${t('automations.sentence.otherFilters', others)}` : '')
  const column = ticket.column ? columnTitle(ticket.column, ctx.workflow) : '…'
  if (ticket.mode === 'create') {
    const agent = columnAgentName(ctx, ticket.column)
    const what = agent
      ? t('automations.sentence.ticket.starts', { column, agent })
      : t('automations.sentence.ticket.waits', { column })
    return t('automations.sentence.two', { when, what })
  }
  if (action.type === 'merge') {
    const what = t(`automations.sentence.merge.${action.approval}`)
    return t('automations.sentence.two', { when, what })
  }
  const role = automationProfile(rule)!
  const agent = findProfile(ctx.profiles, role)?.name ?? roleName(role)
  const what =
    action.type === 'review'
      ? t('automations.sentence.review', { agent })
      : t(`automations.sentence.agent.${action.output}`, { agent })
  const then =
    ticket.mode === 'agent'
      ? t('automations.sentence.ticket.agent', { column })
      : t('automations.sentence.ticket.none')
  return t('automations.sentence.three', { when, what, then })
}

/** What the board will do with the ticket, under the choice of its column. */
export function columnNote(rule: AutomationInput, ctx: FormContext): string {
  const { column, mode } = rule.ticket
  if (mode !== 'create' || !column) return ''
  const agent = columnAgentName(ctx, column)
  if (agent) return t('automations.form.columnStarts', { agent })
  // The project launches its agents by hand.
  const manual = startsAgent(ctx.workflow, column) && !ctx.autoRun
  return manual ? t('automations.form.columnManual') : t('automations.form.columnWaits')
}

// ── Executions ─────────────────────────────────────────────────────────────

export const stateLabel = (state: ExecutionState) => t(`automations.states.${state}`)

export const STATE_CHIPS: Record<ExecutionState, string> = {
  waiting: 'chip-outline',
  running: 'chip-info',
  question: 'chip-warn',
  approval: 'chip-warn',
  done: 'chip-ok',
  failed: 'chip-danger',
  abandoned: '',
}

/** It cannot run, its forge or its feed does not answer, or its last execution failed. */
export const isFailing = (automation: Automation, status?: AutomationStatus) =>
  automation.problem !== undefined ||
  automation.readError !== undefined ||
  automation.lastExecution?.state === 'failed' ||
  (status?.error !== undefined && triggerSpec(automation.trigger.type).needsForge)

/** Its source is read regularly, and can be read right now: the forge, or a feed. */
export const readsSource = (automation: Automation, status?: AutomationStatus) =>
  status?.forge === true || automation.trigger.type === 'feed'

export const targetLabel = (target: AutomationTarget) =>
  target.kind === 'pr' ? `PR #${target.number}` : `Issue #${target.number}`

export function stepLabel(step: ExecutionStep): string {
  const { profile, ...params } = step.params ?? {}
  return t(`automations.steps.${step.code}`, {
    ...params,
    ...(profile !== undefined && { agent: roleName(String(profile)) }),
  })
}

/** What became of an event of the journal, with the reason. */
export function entryText(entry: JournalEntry): string {
  if (entry.reason) return errorText(entry.reason)
  if (entry.outcome === 'started') {
    return entry.execution?.reason ? errorText(entry.execution.reason) : ''
  }
  return t(`automations.outcomeDetails.${entry.outcome}`, entry.params)
}

/** Links to what an execution gave. */
export function hasResult(execution: AutomationExecution): boolean {
  return Boolean(execution.prUrl || execution.ticketId || execution.tickets.length)
}
