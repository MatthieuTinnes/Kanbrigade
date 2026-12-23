import { describe, expect, it } from 'vitest'
import { BUILTIN_PROFILES } from './agent-profile.js'
import {
  actionProblem,
  automationProblem,
  AutomationInput,
  AutomationSettings,
  AutomationTrigger,
  columnAgentName,
  notifyMoments,
  outputProblem,
  ticketModeProblem,
  type AutomationAction,
  type AutomationContext,
} from './automation.js'
import { isCron, nextDates, scheduleCron } from './automation-schedule.js'
import { DEFAULT_WORKFLOW, type Workflow } from './column.js'
import { ScheduleTrigger } from './automation.js'

/** The default board, where `dev` starts its agent by itself. */
const workflow: Workflow = {
  ...DEFAULT_WORKFLOW,
  columns: DEFAULT_WORKFLOW.columns.map((c) => (c.id === 'dev' ? { ...c, autoStart: true } : c)),
}
const profiles = BUILTIN_PROFILES
const ctx: AutomationContext = { workflow, profiles, forge: true }

const trigger = (value: object) => AutomationTrigger.parse(value)
const TRIGGERS = {
  schedule: trigger({ type: 'schedule' }),
  issue: trigger({ type: 'issue' }),
  pullRequest: trigger({ type: 'pullRequest', authors: ['alice'] }),
  ciFailure: trigger({ type: 'ci', result: 'failure', authors: ['alice'] }),
  ciSuccess: trigger({ type: 'ci', result: 'success', authors: ['alice'] }),
  commentOnIssue: trigger({ type: 'comment', on: 'issues', accounts: ['alice'] }),
  commentOnPr: trigger({ type: 'comment', on: 'prs', accounts: ['alice'] }),
  commentOnBoth: trigger({ type: 'comment', accounts: ['alice'] }),
  feed: trigger({ type: 'feed', url: 'https://blog.example/feed.xml' }),
}

const input = (value: object) =>
  AutomationInput.parse({ name: 'Test', actions: [{ type: 'agent' }], ...value })
const problem = (value: object, context = ctx) => automationProblem(input(value), context)?.code

describe('what can be combined', () => {
  // The table of the specification: report, new PR, push, review, merge.
  it.each([
    ['schedule', [true, true, false, false, false]],
    ['issue', [true, true, false, false, false]],
    ['pullRequest', [true, false, true, true, false]],
    ['ciFailure', [true, false, true, true, false]],
    ['ciSuccess', [true, false, true, true, true]],
    ['commentOnIssue', [true, true, false, false, false]],
    ['commentOnPr', [true, false, true, true, true]],
    ['commentOnBoth', [true, false, false, false, false]],
    ['feed', [true, false, false, false, false]],
  ] as const)('%s', (name, expected) => {
    const from = TRIGGERS[name]
    expect([
      outputProblem({ trigger: from, trustExternal: false }, 'report') === undefined,
      outputProblem({ trigger: from, trustExternal: false }, 'newPr') === undefined,
      outputProblem({ trigger: from, trustExternal: false }, 'push') === undefined,
      actionProblem(from, 'review') === undefined,
      actionProblem(from, 'merge') === undefined,
    ]).toEqual(expected)
  })

  it('keeps the contextual result for the requests', () => {
    const on = (trigger: AutomationTrigger) => ({ trigger, trustExternal: false })
    expect(outputProblem(on(TRIGGERS.commentOnBoth), 'context')).toBeUndefined()
    expect(outputProblem(on(TRIGGERS.issue), 'context')?.code).toBe('automationNeedsRequest')
  })

  it.each([
    [{ type: 'agent', output: 'report' }, [true, true, true]],
    [{ type: 'agent', output: 'newPr' }, [true, true, false]],
    [{ type: 'agent', output: 'push' }, [true, true, false]],
    [{ type: 'review' }, [true, false, true]],
    [{ type: 'merge' }, [true, false, false]],
  ])('offers the tickets of %j', (action, expected) => {
    const modes = (['none', 'create', 'agent'] as const).map(
      (mode) => ticketModeProblem(action as AutomationAction, mode) === undefined,
    )
    expect(modes).toEqual(expected)
  })

  it('leaves a project without a forge the schedule, with a report or a ticket', () => {
    const local = { ...ctx, forge: false }
    const on = TRIGGERS.schedule
    expect(problem({ trigger: on }, local)).toBeUndefined()
    expect(
      problem({ trigger: on, ticket: { mode: 'create', column: 'dev' } }, local),
    ).toBeUndefined()
    const pr = { type: 'agent', output: 'newPr', profile: 'dev' }
    expect(problem({ trigger: on, actions: [pr] }, local)).toBe('automationNeedsForge')
    expect(problem({ trigger: TRIGGERS.issue }, local)).toBe('automationNeedsForge')
  })

  it('only lets the agents of a feed read, without asking for authors it does not have', () => {
    const on = TRIGGERS.feed
    const local = { ...ctx, forge: false }
    expect(problem({ trigger: on }, local)).toBeUndefined()
    const ticket = (column: string) => ({ mode: 'create', column })
    expect(problem({ trigger: on, ticket: ticket('backlog') }, local)).toBeUndefined()
    expect(problem({ trigger: on, ticket: ticket('dev') })).toBe('automationFeedExternal')
    const write = { type: 'agent', output: 'newPr', profile: 'dev' }
    expect(problem({ trigger: on, actions: [write] })).toBe('automationFeedExternal')
    const { id } = profiles.find((p) => p.access === 'execute')!
    const report = { type: 'agent', output: 'report', profile: id }
    expect(problem({ trigger: on, actions: [report] })).toBe('automationFeedExternal')
  })

  it.each(['', 'blog.example/feed', 'ftp://blog.example/feed', 'file:///etc/passwd'])(
    'refuses %j as the address of a feed',
    (url) => {
      expect(problem({ trigger: { type: 'feed', url } })).toBe('automationFeedUrlInvalid')
    },
  )

  it('asks for what is missing', () => {
    expect(problem({ trigger: { type: 'comment' } })).toBe('automationAccountRequired')
    expect(problem({ trigger: { type: 'issue', label: '' } })).toBe('automationLabelRequired')
    expect(problem({ trigger: { type: 'schedule', timezone: 'Mars/Base' } })).toBe(
      'automationTimezoneInvalid',
    )
    expect(problem({ trigger: { type: 'schedule', frequency: 'cron', cron: '* *' } })).toBe(
      'automationCronInvalid',
    )
    expect(problem({ trigger: TRIGGERS.issue, ticket: { mode: 'create' } })).toBe(
      'automationColumnRequired',
    )
    const gone = { mode: 'create', column: 'gone' }
    expect(problem({ trigger: TRIGGERS.issue, ticket: gone })).toBe('columnUnknown')
  })
})

describe('profiles', () => {
  const on = TRIGGERS.issue
  it('fit the expected result by their capabilities', () => {
    const agent = (output: string, profile: string) =>
      problem({ trigger: on, actions: [{ type: 'agent', output, profile }] })
    expect(agent('newPr', 'dev')).toBeUndefined()
    expect(agent('newPr', 'review')).toBe('automationProfileCannotPush')
    expect(agent('report', 'dev')).toBe('automationProfileWrites')
    expect(agent('report', 'gone')).toBe('automationProfileMissing')
    const review = (profile: string) =>
      problem({ trigger: TRIGGERS.pullRequest, actions: [{ type: 'review', profile }] })
    expect(review('review')).toBeUndefined()
    expect(review('analyst')).toBe('automationProfileCannotReview')
  })

  it('do not count when the ticket hands the work to the board', () => {
    const actions = [{ type: 'agent', output: 'push', profile: 'gone' }]
    const ticket = { mode: 'create', column: 'dev' }
    expect(problem({ trigger: on, actions, ticket })).toBeUndefined()
  })
})

describe('events from outside', () => {
  const anyone = { type: 'pullRequest' }
  const openedIssue = { type: 'issue', moment: 'opened' }

  it('never let an agent change the code, directly or through a ticket', () => {
    const push = [{ type: 'agent', output: 'push', profile: 'dev' }]
    expect(problem({ trigger: anyone, actions: push })).toBe('automationUntrustedWrite')
    expect(problem({ trigger: TRIGGERS.pullRequest, actions: push })).toBeUndefined()
    // The name of a branch is chosen by whoever opens the pull request.
    const byBranch = { ...anyone, sourceBranches: ['renovate/*'] }
    expect(problem({ trigger: byBranch, actions: push })).toBe('automationUntrustedWrite')

    const inDev = { mode: 'create', column: 'dev' }
    expect(problem({ trigger: openedIssue, ticket: inDev })).toBe('automationUntrustedColumn')
    const inBacklog = { mode: 'create', column: 'backlog' }
    expect(problem({ trigger: openedIssue, ticket: inBacklog })).toBeUndefined()
    expect(
      problem({ trigger: { ...openedIssue, authors: ['alice'] }, ticket: inDev }),
    ).toBeUndefined()
    // Setting a label is a decision of someone of the project.
    expect(problem({ trigger: TRIGGERS.issue, ticket: inDev })).toBeUndefined()
  })

  it('only get a reviewer that runs nothing', () => {
    const review = (profile: string) =>
      problem({ trigger: anyone, actions: [{ type: 'review', profile }] })
    expect(review('pr-review')).toBeUndefined()
    expect(review('review')).toBe('automationProfileExecutes')
  })

  it('always leave the merge to the user', () => {
    const merge = (approval: string, on: object = { type: 'ci', result: 'success' }) =>
      problem({ trigger: on, actions: [{ type: 'merge', approval }] })
    expect(merge('always')).toBeUndefined()
    expect(merge('modified')).toBe('automationUntrustedMerge')
    expect(merge('never', { type: 'ci', result: 'success', sourceBranches: ['renovate/*'] })).toBe(
      'automationUntrustedMerge',
    )
    expect(merge('never', TRIGGERS.ciSuccess)).toBeUndefined()
  })

  it('get everything once the user trusts them, but not what never goes together', () => {
    const trusted = (value: object) => problem({ trustExternal: true, ...value })
    const write = (output: string) => [{ type: 'agent', output, profile: 'dev' }]
    const inDev = { mode: 'create', column: 'dev' }
    expect(trusted({ trigger: anyone, actions: write('push') })).toBeUndefined()
    expect(trusted({ trigger: openedIssue, ticket: inDev })).toBeUndefined()
    expect(trusted({ trigger: TRIGGERS.feed, actions: write('newPr') })).toBeUndefined()
    expect(trusted({ trigger: TRIGGERS.feed, ticket: inDev })).toBeUndefined()
    const merge = [{ type: 'merge', approval: 'never' }]
    expect(trusted({ trigger: { type: 'ci', result: 'success' }, actions: merge })).toBeUndefined()
    expect(trusted({ trigger: anyone, actions: merge })).toBe('automationMergeNeedsCi')
    const decided = { mode: 'agent', column: 'dev' }
    expect(trusted({ trigger: TRIGGERS.feed, ticket: decided })).toBe('automationColumnStartsAgent')
  })
})

it('never lets an agent create its tickets where another agent starts', () => {
  const ticket = (column: string) =>
    problem({ trigger: TRIGGERS.schedule, ticket: { mode: 'agent', column } })
  expect(ticket('dev')).toBe('automationColumnStartsAgent')
  expect(ticket('backlog')).toBeUndefined()
})

it('announces the agent that starts in a column', () => {
  expect(columnAgentName({ workflow, profiles, autoRun: true }, 'dev')).toBe('Dev')
  expect(columnAgentName({ workflow, profiles, autoRun: false }, 'dev')).toBeUndefined()
  expect(columnAgentName({ workflow, profiles, autoRun: true }, 'backlog')).toBeUndefined()
})

it('gives every option a default, so that a stored automation outlives new ones', () => {
  const stored = { name: 'Old', trigger: { type: 'ci' }, actions: [{ type: 'merge' }] }
  expect(AutomationInput.parse(stored)).toMatchObject({
    enabled: true,
    trustExternal: false,
    trigger: { result: 'failure', branches: ['@default'], ticketPrs: false },
    actions: [{ method: 'squash', approval: 'always', requireReview: false }],
    ticket: { mode: 'none', max: 1 },
    limits: { perDay: 10, attempts: 2 },
    notify: { mode: 'settings', on: ['approval', 'question', 'done', 'failed', 'limit'] },
  })
  expect(AutomationSettings.parse({})).toEqual({ enabled: true })
  expect(AutomationInput.safeParse({ ...stored, actions: [] }).success).toBe(false)
  const two = [{ type: 'merge' }, { type: 'merge' }]
  expect(AutomationInput.safeParse({ ...stored, actions: two }).success).toBe(false)
})

it('offers the notifications its executions can give', () => {
  const moments = (action: object, ticket: object = {}) =>
    notifyMoments(
      AutomationInput.parse({ name: 'x', trigger: { type: 'ci' }, actions: [action], ticket }),
    )
  expect(moments({ type: 'agent' })).toEqual(['question', 'done', 'failed', 'limit'])
  expect(moments({ type: 'merge' })).toEqual(['approval', 'done', 'failed', 'limit'])
  expect(moments({ type: 'merge', approval: 'never' })).toEqual(['done', 'failed', 'limit'])
  // The agent of the column asks its questions about the ticket.
  const created = { mode: 'create', column: 'dev' }
  expect(moments({ type: 'agent' }, created)).toEqual(['done', 'failed', 'limit'])
})

describe('schedules', () => {
  const schedule = (value: object) => ScheduleTrigger.parse({ type: 'schedule', ...value })

  it('writes the simple frequencies as cron expressions', () => {
    expect(scheduleCron(schedule({ frequency: 'daily', time: '07:30' }))).toBe('30 7 * * *')
    expect(scheduleCron(schedule({}))).toBe('0 8 * * 1')
    expect(scheduleCron(schedule({ weekday: 7 }))).toBe('0 8 * * 0')
    expect(scheduleCron(schedule({ frequency: 'monthly', day: 15 }))).toBe('0 8 15 * *')
    expect(isCron('*/5 9-17 * * 1-5')).toBe(true)
    expect(isCron('0 0 31 2 *')).toBe(false)
    expect(isCron('* * * * * *')).toBe(false)
  })

  it('gives its dates in the time zone, across the change of the clocks', () => {
    const from = new Date('2026-03-20T12:00:00Z')
    const dates = nextDates(schedule({ timezone: 'Europe/Paris' }), from, 3)
    expect(dates.map((d) => d.toISOString())).toEqual([
      '2026-03-23T07:00:00.000Z',
      '2026-03-30T06:00:00.000Z',
      '2026-04-06T06:00:00.000Z',
    ])
    expect(nextDates(schedule({ timezone: 'Mars/Base' }), from, 3)).toEqual([])
  })
})
