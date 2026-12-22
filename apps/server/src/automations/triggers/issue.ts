import { triggerSpec, type IssueTrigger } from '@kanbrigade/shared'
import type { IssueInfo } from '../../forges/forge-client.js'
import type { AutomationEvent } from '../event.js'
import { hasLabel, matchesAuthors } from '../matching.js'
import type { TriggerReader } from './types.js'

export const issueEvent = (key: string, issue: IssueInfo, trusted: boolean): AutomationEvent => ({
  key,
  title: issue.title,
  url: issue.url,
  variables: {
    title: issue.title,
    description: issue.body,
    author: issue.author,
    url: issue.url,
  },
  trusted,
  target: { kind: 'issue', number: issue.number },
})

/** The open issues: an issue triggers an automation once. */
export const issue: TriggerReader<IssueTrigger> = {
  intervalMs: ({ ciPollMinutes }) => ciPollMinutes * 60_000,
  async read(trigger, ctx) {
    const forge = await ctx.forge()
    const labeled = trigger.moment === 'labeled'
    const issues = await forge.issues(labeled ? { label: trigger.label } : { since: ctx.since })
    return issues.map((item) => {
      const key = `issue:${item.number}`
      return {
        key,
        bornAt: item.createdAt,
        // The forge does not say when a label was set: only that it is there.
        at: labeled ? undefined : item.createdAt,
        matches: async () =>
          matchesAuthors(item.author, trigger) &&
          (!trigger.labels.length || hasLabel(item.labels, trigger.labels)),
        event: async () => issueEvent(key, item, triggerSpec('issue').trusted(trigger)),
      }
    })
  },
}
