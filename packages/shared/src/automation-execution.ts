import { z } from 'zod'
import {
  ActionType,
  AgentOutput,
  AutomationInput,
  AutomationSettings,
  TicketMode,
  TriggerType,
} from './automation.js'
import { ErrorInfo, ErrorParamValues } from './errors.js'

/** What an automation watches gave: an issue, a pull request, a date… */
export const AutomationTarget = z.object({
  kind: z.enum(['issue', 'pr']),
  number: z.number().int().positive(),
})
export type AutomationTarget = z.infer<typeof AutomationTarget>

/** `waiting`: in the queue, or for another agent or a review. */
export const ExecutionState = z.enum([
  'waiting',
  'running',
  'question',
  'approval',
  'done',
  'failed',
  'abandoned',
])
export type ExecutionState = z.infer<typeof ExecutionState>

export const FINAL_EXECUTION_STATES: readonly ExecutionState[] = ['done', 'failed', 'abandoned']

/** States that wait for the user: the sidebar's badge. */
export const ATTENTION_EXECUTION_STATES: readonly ExecutionState[] = ['approval', 'question']

export const isExecutionOver = (state: ExecutionState) => FINAL_EXECUTION_STATES.includes(state)

export const ExecutionStepCode = z.enum([
  'created',
  'agentStarted',
  'questionAsked',
  'questionAnswered',
  'agentFinished',
  'nothingToChange',
  'reportPublished',
  'reviewSubmitted',
  'reviewPublished',
  'reviewOutdated',
  'pullRequestOpened',
  'pushed',
  'ticketCreated',
  'ticketMoved',
  'approvalAsked',
  'approved',
  'rejected',
  'merged',
  'stopped',
  'retried',
])
export type ExecutionStepCode = z.infer<typeof ExecutionStepCode>

export const ExecutionStep = z.object({
  code: ExecutionStepCode,
  params: ErrorParamValues.optional(),
  at: z.string(),
})
export type ExecutionStep = z.infer<typeof ExecutionStep>

/** The handling of one event by one automation, from start to end. */
export const AutomationExecution = z.object({
  id: z.string(),
  projectId: z.string(),
  /** The automation may be deleted since: its name stays. */
  automationId: z.string(),
  automationName: z.string(),
  trigger: TriggerType,
  action: ActionType,
  output: AgentOutput.optional(),
  ticketMode: TicketMode,
  title: z.string(),
  url: z.string().optional(),
  target: AutomationTarget.optional(),
  /** Nobody the project trusts vouches for the event: the agent only reads… */
  external: z.boolean(),
  /** … unless its automation trusts the events from outside. */
  trustExternal: z.boolean(),
  /** Launched by hand. */
  manual: z.boolean(),
  state: ExecutionState,
  /** Why it waits, failed or was abandoned. */
  reason: ErrorInfo.optional(),
  /** Commit of the pull request the event was about. */
  headSha: z.string().optional(),
  runId: z.string().optional(),
  /** Ticket created or moved, or the one the pull request is linked to. */
  ticketId: z.number().optional(),
  /** Tickets the agent created. */
  tickets: z.array(z.number()),
  prUrl: z.string().optional(),
  /** New commits came while the review was going. */
  outdated: z.boolean(),
  steps: z.array(ExecutionStep),
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().optional(),
})
export type AutomationExecution = z.infer<typeof AutomationExecution>

/** An execution with what only its page shows. */
export const AutomationExecutionDetail = AutomationExecution.extend({
  /** What the event said: description, author, comment… */
  variables: z.record(z.string(), z.string()),
  instructions: z.string(),
  /** Text the agent ended with. */
  report: z.string().optional(),
})
export type AutomationExecutionDetail = z.infer<typeof AutomationExecutionDetail>

/**
 * What became of an event: handled (`started`), or why it was set aside. `missed`: Kanbrigade was
 * stopped at that date.
 */
export const JournalOutcome = z.enum([
  'started',
  'dailyLimit',
  'attemptsLimit',
  'refused',
  'overlap',
  'missed',
])
export type JournalOutcome = z.infer<typeof JournalOutcome>

export const JournalEntry = z.object({
  id: z.number(),
  projectId: z.string(),
  automationId: z.string(),
  automationName: z.string(),
  /** What became of its execution. */
  execution: z
    .object({ id: z.string(), state: ExecutionState, reason: ErrorInfo.optional() })
    .optional(),
  title: z.string(),
  url: z.string().optional(),
  outcome: JournalOutcome,
  /** Why a `refused` event was, or the parameters of the outcome. */
  reason: ErrorInfo.optional(),
  params: ErrorParamValues,
  /** The event was set aside, and can still be launched by hand. */
  launchable: z.boolean(),
  at: z.string(),
})
export type JournalEntry = z.infer<typeof JournalEntry>

/** Lines the journal keeps per project. */
export const JOURNAL_LINES = 500

export const Automation = AutomationInput.extend({
  id: z.string(),
  projectId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Why it cannot run anymore: the board or the profiles changed. */
  problem: ErrorInfo.optional(),
  /** Why its own source (a feed) could not be read last time; the forge has the project's status. */
  readError: ErrorInfo.optional(),
  /** Next date of a schedule. */
  nextAt: z.string().optional(),
  /** Executions of the day that count in `limits.perDay`: those launched by hand do not. */
  today: z.number().int().nonnegative(),
  lastExecution: z
    .object({ id: z.string(), state: ExecutionState, title: z.string(), at: z.string() })
    .optional(),
})
export type Automation = z.infer<typeof Automation>

/** State of the project's forge account and of its polling, for the page and the form. */
export const AutomationStatus = z.object({
  /** The project has a GitHub or GitLab repository. */
  forge: z.boolean(),
  /** Login of the owner's account; absent when it is disconnected. */
  login: z.string().optional(),
  /** Why the forge does not answer: account disconnected, missing rights… */
  error: ErrorInfo.optional(),
  lastAt: z.string().optional(),
})
export type AutomationStatus = z.infer<typeof AutomationStatus>

/** Lines of each project's journal the page of every project reads. */
export const OVERVIEW_JOURNAL_LINES = 100

/** The automations of a project, for the page that shows those of every project. */
export const ProjectAutomations = z.object({
  projectId: z.string(),
  automations: z.array(Automation),
  settings: AutomationSettings,
  /** As the last reads of the forge left it. */
  status: AutomationStatus,
  /** The latest lines first, up to `OVERVIEW_JOURNAL_LINES`. */
  journal: z.array(JournalEntry),
})
export type ProjectAutomations = z.infer<typeof ProjectAutomations>

export const AutomationPreviewBody = AutomationInput.pick({ trigger: true }).extend({
  /** An existing automation: says which items it already handled. */
  id: z.string().optional(),
})
export type AutomationPreviewBody = z.infer<typeof AutomationPreviewBody>

/** What an automation would react to right now, or its next dates. Nothing is launched. */
export const AutomationPreview = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      url: z.string().optional(),
      target: AutomationTarget.optional(),
      author: z.string().optional(),
      handled: z.boolean(),
    }),
  ),
  dates: z.array(z.string()),
})
export type AutomationPreview = z.infer<typeof AutomationPreview>

/** `key`: item of the preview; absent for a schedule. */
export const LaunchAutomationBody = z.object({ key: z.string().optional() })
export type LaunchAutomationBody = z.infer<typeof LaunchAutomationBody>
