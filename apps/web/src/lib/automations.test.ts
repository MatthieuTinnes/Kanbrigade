import {
  AutomationInput,
  automationProblem,
  BUILTIN_PROFILES,
  DEFAULT_WORKFLOW,
  type Workflow,
} from '@kanbrigade/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { automationTemplate, blankAutomation, TEMPLATE_IDS } from './automation-templates'
import {
  columnNote,
  fittingProfiles,
  optionProblem,
  pushesToBots,
  repair,
  summary,
  withAction,
  withTrigger,
  type FormContext,
} from './automations'

const workflow: Workflow = {
  ...DEFAULT_WORKFLOW,
  columns: DEFAULT_WORKFLOW.columns.map((c) => (c.id === 'dev' ? { ...c, autoStart: true } : c)),
}
let ctx: FormContext

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'fr'
  ctx = { workflow, profiles: BUILTIN_PROFILES, forge: true, autoRun: true }
})

const template = (id: (typeof TEMPLATE_IDS)[number]) =>
  automationTemplate(id, { workflow, profiles: ctx.profiles, status: { login: 'matthieu' } })
const rule = (value: object) =>
  AutomationInput.parse({ name: 'Test', actions: [{ type: 'agent' }], ...value })

describe('templates', () => {
  it.each(TEMPLATE_IDS)('%s can be saved as it is', (id) => {
    expect(automationProblem(template(id), ctx)).toBeUndefined()
    // It goes through the same form: nothing in it needs a repair.
    expect(repair(template(id), ctx)).toEqual(template(id))
  })

  it('say what they do in a sentence', () => {
    expect(summary(template('fixCi'), ctx)).toBe(
      'Quand la CI échoue sur une PR de matthieu, lancer l’agent Dev et pousser sur la PR, sans ticket.',
    )
    expect(summary(template('answerIssue'), ctx)).toBe(
      'Quand le label « kanbrigade » est posé sur une issue, créer un ticket dans Dev, où l’agent Dev démarre.',
    )
    expect(summary(template('mergeBumps'), ctx)).toBe(
      'Quand la CI réussit sur une PR de dependabot[bot] ou renovate[bot] (avec 2 autres filtres), merger la PR, après votre validation si Kanbrigade l’a modifiée.',
    )
    i18n.global.locale.value = 'en'
    expect(summary(template('weeklyAudit'), ctx)).toMatch(
      /^Every Monday at 08:00, launch the .+ agent for a report, with a ticket in .+ if the agent finds it useful\.$/,
    )
  })

  it('count the filters the sentence does not name', () => {
    const onCi = (filters: object) =>
      summary(rule({ trigger: { type: 'ci', result: 'failure', ...filters } }), ctx)
    expect(onCi({})).not.toContain('filtre')
    expect(onCi({ branches: ['release/*'] })).toContain('(avec 1 autre filtre)')
    expect(onCi({ branches: ['@default', 'next'], labels: ['bug'] })).toContain(
      '(avec 2 autres filtres)',
    )
    expect(summary(rule({ trigger: { type: 'issue', excludeAuthors: ['bob'] } }), ctx)).toContain(
      '(avec 1 autre filtre)',
    )
  })

  it('warn before pushing on the branch of a bot', () => {
    expect(pushesToBots(template('fixBumps'))).toBe(true)
    expect(pushesToBots(template('fixCi'))).toBe(false)
  })
})

describe('changing the form', () => {
  it('takes what the new trigger can do, and keeps the filters that still mean something', () => {
    const start = template('fixCi')
    const defaults = { timezone: 'Europe/Paris', account: 'matthieu' }
    const onIssue = repair(
      { ...start, trigger: withTrigger(start.trigger, 'issue', defaults) },
      ctx,
    )
    expect(onIssue.trigger).toMatchObject({ type: 'issue', authors: ['matthieu'] })
    expect(onIssue.actions[0]).toMatchObject({ type: 'agent', output: 'newPr', profile: 'dev' })
    const onComment = repair(
      { ...start, trigger: withTrigger(start.trigger, 'comment', defaults) },
      ctx,
    )
    expect(onComment.trigger).toMatchObject({ accounts: ['matthieu'] })
    expect(onComment.actions[0]).toMatchObject({ output: 'context' })
    const merge = template('mergeBumps')
    const scheduled = repair(
      { ...merge, trigger: withTrigger(merge.trigger, 'schedule', defaults) },
      ctx,
    )
    expect(scheduled.trigger).toMatchObject({ timezone: 'Europe/Paris' })
    expect(scheduled.actions[0]).toMatchObject({ type: 'agent', output: 'report' })
    expect(automationProblem(scheduled, ctx)).toBeUndefined()
  })

  it('only keeps for a feed what reads', () => {
    const start = rule({
      trigger: { type: 'issue' },
      actions: [{ type: 'agent', output: 'newPr', profile: 'dev' }],
      ticket: { mode: 'create', column: 'dev' },
    })
    const trigger = withTrigger(start.trigger, 'feed', { timezone: 'UTC' })
    const next = repair({ ...start, trigger }, ctx)
    expect(next.ticket).toMatchObject({ mode: 'create', column: 'backlog' })
    const report = repair({ ...next, ticket: { ...next.ticket, mode: 'none' } }, ctx)
    expect(report.actions[0]).toMatchObject({ output: 'report', profile: 'analyst' })
    expect(automationProblem(report, ctx)?.code).toBe('automationFeedUrlInvalid')
    expect(optionProblem(report, 'output', 'newPr', ctx)?.code).toBe('automationFeedExternal')

    const url = 'https://blog.example/feed.xml?token=secret'
    const watching = (filters: object) =>
      summary({ ...report, trigger: { ...trigger, ...filters } as never }, ctx)
    expect(watching({})).toMatch(/^Quand un article paraît sur …, /)
    expect(watching({ url, keywords: ['vue', 'vite'], excludeKeywords: ['emploi'] })).toBe(
      'Quand un article qui mentionne vue ou vite paraît sur blog.example (avec 1 autre filtre), lancer l’agent Analyst pour un rapport, sans ticket.',
    )
  })

  it('keeps what writes for a feed the user trusts, until the trust is gone', () => {
    const start = template('breakingReleases')
    expect(start).toMatchObject({ trustExternal: true, trigger: { type: 'feed' } })
    expect(optionProblem(start, 'output', 'newPr', ctx)).toBeUndefined()
    const next = repair({ ...start, trustExternal: false }, ctx)
    expect(next.actions[0]).toMatchObject({ output: 'report', profile: 'analyst' })
    expect(automationProblem(next, ctx)).toBeUndefined()
  })

  it('takes a profile able to do the work', () => {
    const reviewed = withAction(template('fixCi').actions[0], 'review')
    const next = repair({ ...template('fixCi'), actions: [reviewed] }, ctx)
    expect(next.actions[0]).toMatchObject({ type: 'review', profile: 'pr-review' })
    expect(fittingProfiles(next, ctx).map((p) => p.id)).not.toContain('dev')
    const [fix] = template('fixCi').actions
    const report = { ...fix, output: 'report' } as typeof fix
    expect(repair({ ...template('fixCi'), actions: [report] }, ctx).actions[0]).toMatchObject({
      profile: 'analyst',
    })
  })

  it('leaves what only the authors forbid, and says why', () => {
    const anyone = rule({
      trigger: { type: 'ci', result: 'failure' },
      actions: [{ type: 'agent', output: 'push', profile: 'dev' }],
    })
    expect(repair(anyone, ctx)).toEqual(anyone)
    expect(automationProblem(anyone, ctx)?.code).toBe('automationUntrustedWrite')
    expect(optionProblem(anyone, 'output', 'push', ctx)?.code).toBe('automationUntrustedWrite')
    expect(optionProblem(anyone, 'output', 'newPr', ctx)?.code).toBe('automationAlreadyPr')
    expect(optionProblem(anyone, 'output', 'report', ctx)).toBeUndefined()
    expect(optionProblem(anyone, 'approval', 'never', ctx)?.code).toBe('automationUntrustedMerge')
  })

  it('says what the board will do with the ticket', () => {
    const inColumn = (column: string) =>
      rule({ trigger: { type: 'issue' }, ticket: { mode: 'create', column } })
    expect(columnNote(inColumn('dev'), ctx)).toBe('L’agent Dev démarrera.')
    expect(columnNote(inColumn('backlog'), ctx)).toBe('Le ticket attendra dans cette colonne.')
    expect(columnNote(inColumn('dev'), { ...ctx, autoRun: false })).toContain('ne lance pas')
  })

  it('starts blank with a form that only lacks its name', () => {
    expect(automationProblem(blankAutomation(), ctx)).toBeUndefined()
    expect(blankAutomation().name).toBe('')
  })
})
