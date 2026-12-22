import type { CommentTrigger } from '@kanbrigade/shared'
import { isOwnComment, withoutQuotes } from '../forge-texts.js'
import { matchesAccount } from '../matching.js'
import { issueEvent } from './issue.js'
import { pullRequestEvent } from './pull-request.js'
import type { TriggerReader } from './types.js'

/** Comments offered by the preview and the launch by hand. */
const PREVIEW_MS = 30 * 24 * 3_600_000

/** The call word stands on its own in the comment, outside the quotes and the code blocks. */
export function calls(body: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const text = withoutQuotes(body).replace(/^(```|~~~)[\s\S]*?^\1/gm, '')
  return new RegExp(`(^|\\s)${escaped}(?=$|[\\s.,:;!?])`, 'i').test(text)
}

/** The new comments of the issues and pull requests: each is read once, edited later or not. */
export const comment: TriggerReader<CommentTrigger> = {
  intervalMs: ({ ciPollMinutes }) => ciPollMinutes * 60_000,
  once: true,
  async read(trigger, ctx) {
    const forge = await ctx.forge()
    const since = ctx.since ?? new Date(ctx.now.getTime() - PREVIEW_MS).toISOString()
    return (await forge.comments(since)).map((item) => {
      const { kind, number } = item.thread
      const key = `comment:${item.id}`
      return {
        key,
        bornAt: item.createdAt,
        at: item.createdAt,
        matches: async () =>
          (trigger.on === 'both' || trigger.on === (kind === 'pr' ? 'prs' : 'issues')) &&
          !isOwnComment(item.body) &&
          matchesAccount(item.author, trigger.accounts) &&
          calls(item.body, trigger.word),
        event: async () => {
          const event =
            kind === 'pr'
              ? pullRequestEvent(key, await forge.pull(number), true)
              : issueEvent(key, await forge.issue(number), true)
          // The author of the event is who asks, not who opened the issue.
          event.variables.author = item.author
          event.variables.comment = item.body
          event.commentId = item.id
          return event
        },
        refused: async () => {
          if (kind !== 'pr') return undefined
          const pr = await forge.pull(number)
          if (pr.state !== 'open') return { code: 'automationPrClosed' }
          return pr.sameRepo ? undefined : { code: 'automationPrFork' }
        },
      }
    })
  },
  async acknowledge(event, forge) {
    if (event.target && event.commentId) {
      await forge.client.react(event.target, event.commentId, 'eyes')
    }
  },
}
