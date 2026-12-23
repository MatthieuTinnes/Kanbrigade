import {
  AutomationInput,
  profileProblem,
  startsAgent,
  type AgentProfile,
  type AutomationStatus,
  type Workflow,
} from '@kanbrigade/shared'
import type { IconName } from '@/components/AppIcon.vue'
import { t } from '@/i18n'

/** What a template takes from the project it is for. */
export interface TemplateContext {
  workflow: Workflow
  profiles: readonly AgentProfile[]
  status: Pick<AutomationStatus, 'login'> | undefined
}

export const TEMPLATE_IDS = [
  'answerIssue',
  'reviewPrs',
  'fixCi',
  'mergeBumps',
  'fixBumps',
  'weeklyAudit',
  'breakingReleases',
  'onRequest',
] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

export const TEMPLATE_ICONS: Record<TemplateId, IconName> = {
  answerIssue: 'question',
  reviewPrs: 'board',
  fixCi: 'gear',
  mergeBumps: 'folder',
  fixBumps: 'gear',
  weeklyAudit: 'calendar',
  breakingReleases: 'bolt',
  onRequest: 'chat',
}

export const isTemplateId = (id: unknown): id is TemplateId =>
  TEMPLATE_IDS.includes(id as TemplateId)

/** Time zone of the browser: the one a user means by "8 o'clock". */
export const userTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/** The pull requests of Dependabot and Renovate, as they are on their usual accounts. */
const BUMPS = {
  authors: ['dependabot[bot]', 'renovate[bot]'],
  sourceBranches: ['dependabot/*', 'renovate/*'],
}

/** Every GitHub repository has this feed; its notes are whole in it. To replace with one's own. */
const EXAMPLE_RELEASES = 'https://github.com/vitest-dev/vitest/releases.atom'

/**
 * The form filled in for a common need. Nothing remembers the template afterwards: it is only a
 * starting point.
 */
export function automationTemplate(id: TemplateId, ctx: TemplateContext): AutomationInput {
  const account = ctx.status?.login ? [ctx.status.login] : []
  const writers = ctx.profiles.filter((p) => !profileProblem(p, 'push', true))
  const dev = (writers.find((p) => p.id === 'dev') ?? writers[0])?.id ?? 'dev'
  const columns = ctx.workflow.columns
  // Where that agent works, best on its own; and where the tickets wait.
  const devColumn =
    columns.find((c) => c.agent === dev && c.autoStart) ?? columns.find((c) => c.agent === dev)
  const waiting = columns.find((c) => !startsAgent(ctx.workflow, c.id))
  const instructions = t(`automations.templates.${id}.instructions`)
  const agent = { type: 'agent', profile: dev, instructions }

  const rules: Record<TemplateId, object> = {
    answerIssue: {
      trigger: { type: 'issue', moment: 'labeled' },
      actions: [{ ...agent, output: 'newPr' }],
      ticket: { mode: 'create', column: devColumn?.id ?? waiting?.id ?? '' },
    },
    reviewPrs: {
      trigger: { type: 'pullRequest', moment: 'both' },
      actions: [{ type: 'review', instructions }],
    },
    fixCi: {
      trigger: { type: 'ci', result: 'failure', authors: account },
      actions: [{ ...agent, output: 'push' }],
    },
    mergeBumps: {
      trigger: {
        type: 'ci',
        result: 'success',
        // The branch alone would not do: anyone chooses the name of theirs.
        ...BUMPS,
        levels: ['patch', 'minor'],
      },
      actions: [{ type: 'merge', approval: 'modified' }],
    },
    fixBumps: {
      trigger: {
        type: 'ci',
        result: 'failure',
        ...BUMPS,
      },
      actions: [{ ...agent, output: 'push' }],
    },
    weeklyAudit: {
      trigger: { type: 'schedule', timezone: userTimezone() },
      actions: [{ type: 'agent', output: 'report', instructions }],
      ticket: { mode: 'agent', column: waiting?.id ?? '' },
      // Its report is what the user waits for.
      notify: { mode: 'custom', on: ['question', 'done', 'failed'] },
    },
    breakingReleases: {
      trigger: {
        type: 'feed',
        url: EXAMPLE_RELEASES,
        keywords: ['breaking change', 'breaking changes'],
      },
      // Nobody of the project writes the release notes, and the agent must change the code.
      trustExternal: true,
      actions: [{ ...agent, output: 'newPr' }],
      // The pull request is what the user waits for.
      notify: { mode: 'custom', on: ['question', 'done', 'failed'] },
    },
    onRequest: {
      trigger: { type: 'comment', accounts: account },
      actions: [{ ...agent, output: 'context' }],
    },
  }
  return AutomationInput.parse({ name: t(`automations.templates.${id}.name`), ...rules[id] })
}

/** The form with nothing chosen: a weekly report. */
export const blankAutomation = (): AutomationInput => ({
  ...AutomationInput.parse({
    name: '-',
    trigger: { type: 'schedule', timezone: userTimezone() },
    actions: [{ type: 'agent' }],
  }),
  name: '',
})
