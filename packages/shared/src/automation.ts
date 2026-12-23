import { z } from 'zod'
import { findProfile, type AgentProfile } from './agent-profile.js'
import { isCron, isTimezone } from './automation-schedule.js'
import { AgentRole, columnTitle, findColumn, type Workflow } from './column.js'
import { errorMessage, type ErrorCode, type ErrorInfo, type ErrorParams } from './errors.js'
import type { Locale } from './locale.js'

/**
 * Automations: "when this happens, do that, with or without a ticket". There is one kind of
 * automation and one form. Each trigger and each action is an entry of a catalogue
 * (`TRIGGER_TYPES`, `ACTION_TYPES`) that declares its fields, what it provides or needs, and its
 * own checks: the form renders the fields, and what can be combined is derived from the rest, in
 * the browser as on the server.
 *
 * Every field has a default, so that a stored automation stays valid when options are added.
 */

const Names = z.array(z.string().trim().min(1).max(200)).max(100)

/** In a list of target branches: the project's main branch. */
export const MAIN_BRANCH_TOKEN = '@default'

// ── Triggers ───────────────────────────────────────────────────────────────

export const ScheduleTrigger = z.object({
  type: z.literal('schedule'),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'cron']).default('weekly'),
  /** 1: Monday … 7: Sunday. */
  weekday: z.number().int().min(1).max(7).default(1),
  /** Every month has the day. */
  day: z.number().int().min(1).max(28).default(1),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default('08:00'),
  cron: z.string().trim().max(100).default(''),
  timezone: z.string().default('UTC'),
})
export type ScheduleTrigger = z.infer<typeof ScheduleTrigger>

export const IssueTrigger = z.object({
  type: z.literal('issue'),
  moment: z.enum(['opened', 'labeled']).default('labeled'),
  /** Label whose addition triggers (`labeled`). */
  label: z.string().trim().max(100).default('kanbrigade'),
  labels: Names.default([]),
  authors: Names.default([]),
  excludeAuthors: Names.default([]),
})
export type IssueTrigger = z.infer<typeof IssueTrigger>

export const BumpLevel = z.enum(['patch', 'minor', 'major'])
export type BumpLevel = z.infer<typeof BumpLevel>

/** Filters on a pull request, shared by the triggers that give one. */
export const PullRequestFilters = z.object({
  authors: Names.default([]),
  excludeAuthors: Names.default([]),
  labels: Names.default([]),
  /** Target branches: names or patterns. */
  branches: Names.default([MAIN_BRANCH_TOKEN]),
  sourceBranches: Names.default([]),
  excludeSourceBranches: Names.default([]),
  /** Patterns: at least one changed file matches. */
  files: Names.default([]),
  /** Levels of a dependency update, read from the title and the description; unreadable: major. */
  levels: z.array(BumpLevel).default([]),
  /** Also the pull requests of the board's tickets. */
  ticketPrs: z.boolean().default(false),
})
export type PullRequestFilters = z.infer<typeof PullRequestFilters>

export const PullRequestTrigger = PullRequestFilters.extend({
  type: z.literal('pullRequest'),
  moment: z.enum(['both', 'opened', 'pushed']).default('both'),
})
export type PullRequestTrigger = z.infer<typeof PullRequestTrigger>

export const CiTrigger = PullRequestFilters.extend({
  type: z.literal('ci'),
  result: z.enum(['failure', 'success', 'any']).default('failure'),
})
export type CiTrigger = z.infer<typeof CiTrigger>

export const DEFAULT_CALL_WORD = '/kanbrigade'

export const CommentTrigger = z.object({
  type: z.literal('comment'),
  word: z.string().trim().max(60).default(DEFAULT_CALL_WORD),
  on: z.enum(['both', 'issues', 'prs']).default('both'),
  /** Accounts whose comments are obeyed; the others are ignored. */
  accounts: Names.default([]),
})
export type CommentTrigger = z.infer<typeof CommentTrigger>

export const FeedTrigger = z.object({
  type: z.literal('feed'),
  /** RSS or Atom feed. */
  url: z.string().trim().max(2000).default(''),
  /** Words or phrases: at least one is in the title or the text of the article. */
  keywords: Names.default([]),
  excludeKeywords: Names.default([]),
})
export type FeedTrigger = z.infer<typeof FeedTrigger>

export const AutomationTrigger = z.discriminatedUnion('type', [
  ScheduleTrigger,
  IssueTrigger,
  PullRequestTrigger,
  CiTrigger,
  CommentTrigger,
  FeedTrigger,
])
export type AutomationTrigger = z.infer<typeof AutomationTrigger>
export const TriggerType = z.enum(['schedule', 'issue', 'pullRequest', 'ci', 'comment', 'feed'])
export type TriggerType = AutomationTrigger['type']

// ── Actions ────────────────────────────────────────────────────────────────

export const AgentOutput = z.enum(['report', 'newPr', 'push', 'context'])
export type AgentOutput = z.infer<typeof AgentOutput>

const Instructions = z.string().max(20_000).default('')

export const AgentAction = z.object({
  type: z.literal('agent'),
  output: AgentOutput.default('report'),
  profile: AgentRole.default('analyst'),
  instructions: Instructions,
  /** Report: also posted as a comment on the issue or the pull request. */
  publish: z.boolean().default(false),
})
export type AgentAction = z.infer<typeof AgentAction>

export const ReviewAction = z.object({
  type: z.literal('review'),
  profile: AgentRole.default('pr-review'),
  instructions: Instructions,
  /** Published on the pull request; off: kept in Kanbrigade. */
  publish: z.boolean().default(true),
})
export type ReviewAction = z.infer<typeof ReviewAction>

export const MergeMethod = z.enum(['squash', 'merge', 'rebase'])
export type MergeMethod = z.infer<typeof MergeMethod>

export const MergeAction = z.object({
  type: z.literal('merge'),
  method: MergeMethod.default('squash'),
  /** `modified`: only when the pull request has a commit of Kanbrigade. */
  approval: z.enum(['always', 'modified', 'never']).default('always'),
  /** Waits for a review by Kanbrigade of the latest commit. */
  requireReview: z.boolean().default(false),
})
export type MergeAction = z.infer<typeof MergeAction>

export const AutomationAction = z.discriminatedUnion('type', [
  AgentAction,
  ReviewAction,
  MergeAction,
])
export type AutomationAction = z.infer<typeof AutomationAction>
export const ActionType = z.enum(['agent', 'review', 'merge'])
export type ActionType = AutomationAction['type']

// ── Automation ─────────────────────────────────────────────────────────────

export const TicketMode = z.enum(['none', 'create', 'agent'])
export type TicketMode = z.infer<typeof TicketMode>

export const AutomationTicket = z.object({
  /** `create`: right away, the board takes over; `agent`: the agent creates it if useful. */
  mode: TicketMode.default('none'),
  /** Column the tickets arrive in; empty: not chosen yet. */
  column: z.string().default(''),
  /** `agent`: tickets one execution may create. */
  max: z.number().int().min(1).max(20).default(1),
})
export type AutomationTicket = z.infer<typeof AutomationTicket>

export const AutomationLimits = z.object({
  perDay: z.number().int().min(1).max(500).default(10),
  /** Successive executions on a pull request without a new commit from outside Kanbrigade. */
  attempts: z.number().int().min(1).max(20).default(2),
})
export type AutomationLimits = z.infer<typeof AutomationLimits>

/** What an execution may notify. `done`: its result is there, or its merge is done. */
export const NotifyMoment = z.enum(['approval', 'question', 'done', 'failed', 'limit'])
export type NotifyMoment = z.infer<typeof NotifyMoment>

/** Notifications of the automation, sent to every device and webhook of the project's owner. */
export const AutomationNotify = z.object({
  /**
   * `settings`: what the owner's settings say (`notifyOn`); `custom`: the moments of `on`, whatever
   * the settings say; `none`: nothing.
   */
  mode: z.enum(['settings', 'custom', 'none']).default('settings'),
  on: z
    .array(NotifyMoment)
    .max(20)
    .default([...NotifyMoment.options]),
})
export type AutomationNotify = z.infer<typeof AutomationNotify>

/** What the form edits. */
export const AutomationInput = z.object({
  name: z.string().trim().min(1, 'automationNameRequired').max(80),
  enabled: z.boolean().default(true),
  trigger: AutomationTrigger,
  /**
   * The user vouches for events anyone may write (`isTrusted`): they are handled like those of the
   * project, without the limits set on what comes from outside.
   */
  trustExternal: z.boolean().default(false),
  /** A list, limited to one action for now. */
  actions: z.tuple([AutomationAction]),
  ticket: AutomationTicket.prefault({}),
  limits: AutomationLimits.prefault({}),
  notify: AutomationNotify.prefault({}),
})
export type AutomationInput = z.infer<typeof AutomationInput>

export const AutomationSettings = z.object({
  /** Main switch of the project: off, nothing triggers and nothing merges. */
  enabled: z.boolean().default(true),
})
export type AutomationSettings = z.infer<typeof AutomationSettings>

/** Only what is sent changes. */
export const UpdateAutomationSettingsBody = z.object({
  enabled: z.boolean().optional(),
})
export type UpdateAutomationSettingsBody = z.infer<typeof UpdateAutomationSettingsBody>

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = AutomationSettings.parse({})

// ── Catalogue ──────────────────────────────────────────────────────────────

type Values = Record<string, unknown>

/** A field of the form: it is drawn from its kind, and named `automations.fields.<key>`. */
export interface AutomationField {
  key: string
  kind:
    | 'choice'
    | 'choices'
    /** Free list; `suggest`: the reserved entry it proposes. */
    | 'list'
    | 'text'
    /** Long text where the trigger's variables can be inserted. */
    | 'instructions'
    | 'number'
    | 'toggle'
    | 'time'
    | 'timezone'
    | 'profile'
  options?: readonly string[]
  suggest?: typeof MAIN_BRANCH_TOKEN
  min?: number
  max?: number
  /** Shown for these values only. */
  when?: (values: Values) => boolean
  /** Has an explanation, `automations.hints.<key>`. */
  hint?: boolean
  /** Rarely needed: folded until it is filled in. */
  advanced?: boolean
}

/** What the target of an event is; a trigger without target gives none of them. */
export type TargetKind = 'issue' | 'pr'

/** Information of the event the instructions can use, as `{{name}}`. */
export type EventVariable =
  'title' | 'description' | 'author' | 'url' | 'comment' | 'failedChecks' | 'date'

interface TriggerSpec<T extends AutomationTrigger> {
  /** Reads the project's forge: a project without one cannot use it. */
  needsForge: boolean
  fields: readonly AutomationField[]
  targets(trigger: T): readonly TargetKind[]
  variables: readonly EventVariable[]
  /**
   * Every event comes from someone the project trusts; otherwise anyone may write its content,
   * and the agents only read, unless the automation says otherwise (`trustExternal`).
   */
  trusted(trigger: T): boolean
  /** Its events are never trusted, whatever the filters: only `trustExternal` lifts that. */
  alwaysExternal?: boolean
  /** The event says a pull request may be merged: its CI passed, or someone allowed asks. */
  allowsMerge(trigger: T): boolean
  /** Someone asks for something: the result may follow where they ask it. */
  isRequest: boolean
  problem(trigger: T): ErrorInfo | undefined
}

const filterFields: readonly AutomationField[] = [
  { key: 'authors', kind: 'list', hint: true },
  { key: 'excludeAuthors', kind: 'list', advanced: true },
  { key: 'labels', kind: 'list', advanced: true },
  { key: 'branches', kind: 'list', suggest: MAIN_BRANCH_TOKEN, hint: true, advanced: true },
  { key: 'sourceBranches', kind: 'list', hint: true },
  { key: 'excludeSourceBranches', kind: 'list', advanced: true },
  { key: 'files', kind: 'list', hint: true, advanced: true },
  { key: 'levels', kind: 'choices', options: BumpLevel.options, hint: true },
  { key: 'ticketPrs', kind: 'toggle', hint: true, advanced: true },
]

const FeedUrl = z.url({ protocol: /^https?$/ })

type TriggerSpecs = { [T in TriggerType]: TriggerSpec<Extract<AutomationTrigger, { type: T }>> }

export const TRIGGER_TYPES: TriggerSpecs = {
  schedule: {
    needsForge: false,
    fields: [
      {
        key: 'frequency',
        kind: 'choice',
        options: ScheduleTrigger.shape.frequency.unwrap().options,
      },
      {
        key: 'weekday',
        kind: 'choice',
        options: ['1', '2', '3', '4', '5', '6', '7'],
        when: (v) => v.frequency === 'weekly',
      },
      { key: 'day', kind: 'number', min: 1, max: 28, when: (v) => v.frequency === 'monthly' },
      { key: 'time', kind: 'time', when: (v) => v.frequency !== 'cron' },
      { key: 'cron', kind: 'text', hint: true, when: (v) => v.frequency === 'cron' },
      { key: 'timezone', kind: 'timezone' },
    ],
    targets: () => [],
    variables: ['date'],
    trusted: () => true,
    allowsMerge: () => false,
    isRequest: false,
    problem: (trigger) => {
      if (!isTimezone(trigger.timezone)) {
        return problem('automationTimezoneInvalid', { timezone: trigger.timezone })
      }
      if (trigger.frequency === 'cron' && !isCron(trigger.cron)) {
        return problem('automationCronInvalid')
      }
      return undefined
    },
  },
  issue: {
    needsForge: true,
    fields: [
      { key: 'moment', kind: 'choice', options: IssueTrigger.shape.moment.unwrap().options },
      { key: 'label', kind: 'text', hint: true, when: (v) => v.moment === 'labeled' },
      { key: 'labels', kind: 'list', advanced: true },
      { key: 'authors', kind: 'list', hint: true },
      { key: 'excludeAuthors', kind: 'list', advanced: true },
    ],
    targets: () => ['issue'],
    variables: ['title', 'description', 'author', 'url'],
    // Setting a label takes rights on the repository: someone looked at the issue.
    trusted: (trigger) => trigger.moment === 'labeled' || trigger.authors.length > 0,
    allowsMerge: () => false,
    isRequest: false,
    problem: (trigger) =>
      trigger.moment === 'labeled' && !trigger.label
        ? problem('automationLabelRequired')
        : undefined,
  },
  pullRequest: {
    needsForge: true,
    fields: [
      { key: 'moment', kind: 'choice', options: PullRequestTrigger.shape.moment.unwrap().options },
      ...filterFields,
    ],
    targets: () => ['pr'],
    variables: ['title', 'description', 'author', 'url'],
    trusted: (trigger) => trigger.authors.length > 0,
    allowsMerge: () => false,
    isRequest: false,
    problem: () => undefined,
  },
  ci: {
    needsForge: true,
    fields: [
      { key: 'result', kind: 'choice', options: CiTrigger.shape.result.unwrap().options },
      ...filterFields,
    ],
    targets: () => ['pr'],
    variables: ['title', 'description', 'author', 'url', 'failedChecks'],
    trusted: (trigger) => trigger.authors.length > 0,
    allowsMerge: (trigger) => trigger.result === 'success',
    isRequest: false,
    problem: () => undefined,
  },
  comment: {
    needsForge: true,
    fields: [
      { key: 'word', kind: 'text', hint: true },
      { key: 'on', kind: 'choice', options: CommentTrigger.shape.on.unwrap().options },
      { key: 'accounts', kind: 'list', hint: true },
    ],
    targets: (trigger) =>
      trigger.on === 'issues' ? ['issue'] : trigger.on === 'prs' ? ['pr'] : ['issue', 'pr'],
    variables: ['title', 'description', 'author', 'url', 'comment'],
    // Only the comments of the accounts allowed get here.
    trusted: () => true,
    allowsMerge: () => true,
    isRequest: true,
    problem: (trigger) => {
      if (!trigger.word) return problem('automationWordRequired')
      return trigger.accounts.length ? undefined : problem('automationAccountRequired')
    },
  },
  feed: {
    needsForge: false,
    fields: [
      { key: 'url', kind: 'text', hint: true },
      { key: 'keywords', kind: 'list', hint: true },
      { key: 'excludeKeywords', kind: 'list', advanced: true },
    ],
    targets: () => [],
    variables: ['title', 'description', 'author', 'url', 'date'],
    // Whoever publishes on the site writes what the agent reads.
    trusted: () => false,
    alwaysExternal: true,
    allowsMerge: () => false,
    isRequest: false,
    problem: (trigger) =>
      FeedUrl.safeParse(trigger.url).success ? undefined : problem('automationFeedUrlInvalid'),
  },
}

/** The entry of a trigger, typed for any of them. */
export const triggerSpec = (type: TriggerType) =>
  TRIGGER_TYPES[type] as unknown as TriggerSpec<AutomationTrigger>

const hasAgentChoices = (values: Values) => values.ticketMode !== 'create'

export const ACTION_TYPES: Record<
  ActionType,
  {
    /** `when` also gets the ticket's mode, as `ticketMode`. */
    fields: readonly AutomationField[]
    /** Launches an agent. */
    agent: boolean
  }
> = {
  agent: {
    agent: true,
    fields: [
      { key: 'output', kind: 'choice', options: AgentOutput.options, when: hasAgentChoices },
      { key: 'profile', kind: 'profile', when: hasAgentChoices },
      { key: 'instructions', kind: 'instructions' },
      {
        key: 'publish',
        kind: 'toggle',
        when: (v) => hasAgentChoices(v) && v.output === 'report' && v.hasTarget === true,
      },
    ],
  },
  review: {
    agent: true,
    fields: [
      { key: 'profile', kind: 'profile', hint: true },
      { key: 'instructions', kind: 'instructions' },
      { key: 'publish', kind: 'toggle' },
    ],
  },
  merge: {
    agent: false,
    fields: [
      { key: 'method', kind: 'choice', options: MergeMethod.options, hint: true },
      {
        key: 'approval',
        kind: 'choice',
        options: MergeAction.shape.approval.unwrap().options,
        hint: true,
      },
      { key: 'requireReview', kind: 'toggle' },
    ],
  },
}

// ── What can be combined ───────────────────────────────────────────────────

function problem<C extends ErrorCode>(code: C, params?: ErrorParams<C>): ErrorInfo {
  return params ? { code, params: params as ErrorInfo['params'] } : { code }
}

/** English text of a problem, for the logs and the agents. */
export const problemText = (info: ErrorInfo) =>
  errorMessage(info.code as ErrorCode, info.params ?? {})

/**
 * The events of the automation may do everything: its trigger only gives those of people the
 * project trusts, or the user chose to trust the others. `vouched`: what is known of one event.
 */
export const isTrusted = (
  { trigger, trustExternal }: Pick<AutomationInput, 'trigger' | 'trustExternal'>,
  vouched = triggerSpec(trigger.type).trusted(trigger),
) => vouched || trustExternal

const onlyPrs = (trigger: AutomationTrigger) => {
  const targets = triggerSpec(trigger.type).targets(trigger)
  return targets.length > 0 && targets.every((kind) => kind === 'pr')
}

export function triggerProblem(type: TriggerType, forge: boolean): ErrorInfo | undefined {
  return triggerSpec(type).needsForge && !forge ? problem('automationNeedsForge') : undefined
}

/** Why the trigger cannot lead to this result of an agent. */
export function outputProblem(
  rule: Pick<AutomationInput, 'trigger' | 'trustExternal'>,
  output: AgentOutput,
  forge = true,
): ErrorInfo | undefined {
  const { trigger } = rule
  const spec = triggerSpec(trigger.type)
  const targets = spec.targets(trigger)
  switch (output) {
    case 'report':
      return undefined
    case 'newPr':
      if (!forge) return problem('automationNeedsForge')
      if (spec.alwaysExternal && !isTrusted(rule)) return problem('automationFeedExternal')
      return targets.includes('pr') ? problem('automationAlreadyPr') : undefined
    case 'push':
      return onlyPrs(trigger) ? undefined : problem('automationNeedsPr')
    case 'context':
      return spec.isRequest ? undefined : problem('automationNeedsRequest')
  }
}

export function actionProblem(
  trigger: AutomationTrigger,
  action: ActionType,
): ErrorInfo | undefined {
  if (action === 'agent') return undefined
  if (!onlyPrs(trigger)) return problem('automationNeedsPr')
  if (action === 'merge' && !triggerSpec(trigger.type).allowsMerge(trigger)) {
    return problem('automationMergeNeedsCi')
  }
  return undefined
}

export function ticketModeProblem(
  action: AutomationAction,
  mode: TicketMode,
): ErrorInfo | undefined {
  if (mode === 'none') return undefined
  const possible =
    action.type === 'agent'
      ? mode === 'create' || action.output === 'report'
      : action.type === 'review' && mode === 'agent'
  return possible ? undefined : problem('automationTicketMode')
}

/** The column starts an agent by itself when a ticket arrives. */
export function startsAgent(workflow: Workflow, column: string): boolean {
  const found = findColumn(workflow, column)
  return Boolean(found?.agent && found.autoStart)
}

/** Columns the tickets of an automation may arrive in: a decided or external one starts no agent. */
export function ticketColumnProblem(
  workflow: Workflow,
  column: string,
  mode: TicketMode,
  trusted: boolean,
): ErrorInfo | undefined {
  const found = findColumn(workflow, column)
  if (!found) {
    return column ? problem('columnUnknown', { id: column }) : problem('automationColumnRequired')
  }
  if (!startsAgent(workflow, column)) return undefined
  if (mode === 'agent') return problem('automationColumnStartsAgent')
  return trusted ? undefined : problem('automationUntrustedColumn')
}

/** Rights a profile needs for what the action expects. */
type ProfileNeed = Exclude<AgentOutput, 'context'> | 'review'

/**
 * Why the profile does not fit. A report or a review never changes the repository, and the agent
 * of an external event only reads: it runs nothing either.
 */
export function profileProblem(
  profile: AgentProfile | undefined,
  need: ProfileNeed,
  trusted: boolean,
): ErrorInfo | undefined {
  if (!profile) return problem('automationProfileMissing')
  if (need === 'newPr' || need === 'push') {
    if (!trusted) return problem('automationUntrustedWrite')
    return profile.access === 'write' && profile.git
      ? undefined
      : problem('automationProfileCannotPush', { profile: profile.name })
  }
  if (need === 'review' && !profile.tools.includes('submit_review')) {
    return problem('automationProfileCannotReview', { profile: profile.name })
  }
  if (profile.access === 'write') {
    return problem('automationProfileWrites', { profile: profile.name })
  }
  return !trusted && profile.access !== 'read'
    ? problem('automationProfileExecutes', { profile: profile.name })
    : undefined
}

/** What the profile of an action must be able to do. */
export function profileNeed(action: AgentAction | ReviewAction): ProfileNeed {
  if (action.type === 'review') return 'review'
  // Both results of a contextual request push commits.
  return action.output === 'context' ? 'newPr' : action.output
}

/** What an automation is checked against: its project, and the profiles of the project's owner. */
export interface AutomationContext {
  workflow: Workflow
  /** The library, with the presets a saved automation may bring in. */
  profiles: readonly AgentProfile[]
  /** The project has a GitHub or GitLab repository. */
  forge: boolean
}

/** Refusals of an external event, which ask to fill in the authors. */
const UNTRUSTED: readonly string[] = [
  'automationUntrustedColumn',
  'automationUntrustedWrite',
  'automationUntrustedMerge',
  'automationProfileExecutes',
] satisfies ErrorCode[]

/** The same refusal for this trigger: one without authors to fill in says so instead. */
export function triggerRefusal(
  trigger: AutomationTrigger,
  refusal: ErrorInfo | undefined,
): ErrorInfo | undefined {
  return refusal && triggerSpec(trigger.type).alwaysExternal && UNTRUSTED.includes(refusal.code)
    ? problem('automationFeedExternal')
    : refusal
}

/**
 * What the rule asks for that an event nobody vouches for cannot get. `vouched`: what is known of
 * the event; by default, of all those of the trigger.
 */
export function trustProblem(
  rule: Pick<AutomationInput, 'trigger' | 'trustExternal' | 'actions' | 'ticket'>,
  ctx: Pick<AutomationContext, 'workflow' | 'profiles'>,
  vouched?: boolean,
): ErrorInfo | undefined {
  return triggerRefusal(rule.trigger, untrustedProblem(rule, ctx, isTrusted(rule, vouched)))
}

function untrustedProblem(
  rule: Pick<AutomationInput, 'actions' | 'ticket'>,
  ctx: Pick<AutomationContext, 'workflow' | 'profiles'>,
  trusted: boolean,
): ErrorInfo | undefined {
  const [action] = rule.actions
  if (rule.ticket.mode !== 'none') {
    const column = ticketColumnProblem(ctx.workflow, rule.ticket.column, rule.ticket.mode, trusted)
    if (column) return column
  }
  // The column's agent does the work: the action's profile and result do not count.
  if (rule.ticket.mode === 'create') return undefined
  if (action.type === 'merge') {
    return trusted || action.approval === 'always' ? undefined : problem('automationUntrustedMerge')
  }
  return profileProblem(findProfile(ctx.profiles, action.profile), profileNeed(action), trusted)
}

/**
 * First reason why the automation cannot be saved nor run, or undefined. The browser shows it
 * before saving, and the server checks it when saving, then again before each execution: the
 * board and the profiles may have changed since.
 */
export function automationProblem(
  rule: Pick<AutomationInput, 'trigger' | 'trustExternal' | 'actions' | 'ticket'>,
  ctx: AutomationContext,
): ErrorInfo | undefined {
  const { trigger, ticket } = rule
  const [action] = rule.actions
  const spec = triggerSpec(trigger.type)
  return (
    triggerProblem(trigger.type, ctx.forge) ??
    spec.problem(trigger) ??
    actionProblem(trigger, action.type) ??
    ticketModeProblem(action, ticket.mode) ??
    (action.type === 'agent' && ticket.mode !== 'create'
      ? outputProblem(rule, action.output, ctx.forge)
      : undefined) ??
    trustProblem(rule, ctx)
  )
}

/** Profile an automation launches itself; none when a ticket's column or nobody does the work. */
export function automationProfile(
  rule: Pick<AutomationInput, 'actions' | 'ticket'>,
): AgentRole | undefined {
  const [action] = rule.actions
  return action.type === 'merge' || rule.ticket.mode === 'create' ? undefined : action.profile
}

/** Moments the executions of the automation can go through. */
export function notifyMoments(rule: Pick<AutomationInput, 'actions' | 'ticket'>): NotifyMoment[] {
  const [action] = rule.actions
  const asksApproval = action.type === 'merge' && action.approval !== 'never'
  return NotifyMoment.options.filter((moment) => {
    if (moment === 'approval') return asksApproval
    return moment !== 'question' || automationProfile(rule) !== undefined
  })
}

/** What a column will do with the ticket, for the form: the agent that starts, if one does. */
export function columnAgentName(
  ctx: Pick<AutomationContext, 'workflow' | 'profiles'> & { autoRun: boolean },
  column: string,
): string | undefined {
  if (!ctx.autoRun || !startsAgent(ctx.workflow, column)) return undefined
  const role = findColumn(ctx.workflow, column)!.agent!
  return findProfile(ctx.profiles, role)?.name ?? role
}

export const ticketColumnTitle = (workflow: Workflow, id: string, locale: Locale) => {
  const column = findColumn(workflow, id)
  return column ? columnTitle(column, locale) : id
}
