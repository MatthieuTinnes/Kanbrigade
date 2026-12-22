import {
  triggerSpec,
  type CiTrigger,
  type PullRequestFilters,
  type PullRequestTrigger,
} from '@kanbrigade/shared'
import type { PullRequestInfo } from '../../forges/forge-client.js'
import type { AutomationEvent } from '../event.js'
import type { ForgeSnapshot } from '../forge-snapshot.js'
import { matchesPullRequest } from '../matching.js'
import type { ReadContext, TriggerReader } from './types.js'

export const pullRequestEvent = (
  key: string,
  pr: PullRequestInfo,
  trusted: boolean,
): AutomationEvent => ({
  key,
  title: pr.title,
  url: pr.url,
  variables: { title: pr.title, description: pr.body, author: pr.author, url: pr.url },
  trusted,
  target: { kind: 'pr', number: pr.number },
  pr: { branch: pr.headBranch, base: pr.baseBranch, headSha: pr.headSha },
})

/** The pull requests the automations look at: not the drafts, nor those of the forks. */
async function readyPulls(forge: ForgeSnapshot): Promise<PullRequestInfo[]> {
  return (await forge.pulls()).filter((pr) => !pr.draft && pr.sameRepo)
}

const matches = (
  pr: PullRequestInfo,
  filters: PullRequestFilters,
  forge: ForgeSnapshot,
  ctx: ReadContext,
) =>
  matchesPullRequest(
    pr,
    filters,
    { defaultBranch: ctx.project.defaultBranch, hasTicket: ctx.hasTicket(pr) },
    () => forge.files(pr.number),
  )

/** The open pull requests, once each (`opened`) or at each of their latest commits. */
export const pullRequest: TriggerReader<PullRequestTrigger> = {
  intervalMs: ({ ciPollMinutes }) => ciPollMinutes * 60_000,
  async read(trigger, ctx) {
    const forge = await ctx.forge()
    return (await readyPulls(forge)).map((pr) => {
      const prefix = `pr:${pr.number}`
      const key = trigger.moment === 'opened' ? prefix : `${prefix}@${pr.headSha}`
      return {
        key,
        bornAt: pr.createdAt,
        silent: trigger.moment === 'pushed' && !ctx.seen(`${prefix}@`),
        matches: () => matches(pr, trigger, forge, ctx),
        event: async () => pullRequestEvent(key, pr, triggerSpec('pullRequest').trusted(trigger)),
      }
    })
  },
}

/** The pull requests whose CI is over, once per commit and result. */
export const ci: TriggerReader<CiTrigger> = {
  intervalMs: ({ ciPollMinutes }) => ciPollMinutes * 60_000,
  async read(trigger, ctx) {
    const forge = await ctx.forge()
    const found = await Promise.all(
      (await readyPulls(forge)).map(async (pr) => {
        // The CI costs a few calls: only for the pull requests the automation is about.
        if (!ctx.baseline && !(await matches(pr, trigger, forge, ctx))) return []
        const { state, failed } = await forge.ci(pr)
        if (state !== 'success' && state !== 'failure') return []
        const key = `ci:${pr.number}@${pr.headSha}:${state}`
        const event = pullRequestEvent(key, pr, triggerSpec('ci').trusted(trigger))
        if (failed.length) event.variables.failedChecks = failed.join(', ')
        return [
          {
            key,
            bornAt: pr.createdAt,
            matches: async () => trigger.result === 'any' || trigger.result === state,
            event: async () => event,
          },
        ]
      }),
    )
    return found.flat()
  },
}
