import { createHash } from 'node:crypto'
import { triggerSpec, type FeedTrigger } from '@kanbrigade/shared'
import type { AutomationEvent } from '../event.js'
import { readFeed, type FeedArticle } from '../feed.js'
import { matchesKeywords } from '../matching.js'
import type { TriggerReader } from './types.js'

/** The sites publish a few times a day at most: no need to ask them more often. */
const INTERVAL_MS = 15 * 60_000
const DAY_MS = 24 * 3_600_000

/** Two feeds may number their articles the same way. */
const articleKey = (feed: string, { id }: FeedArticle) =>
  `feed:${createHash('sha256').update(`${feed}\n${id}`).digest('hex').slice(0, 32)}`

const feedEvent = (key: string, article: FeedArticle, trusted: boolean): AutomationEvent => ({
  key,
  title: article.title,
  url: article.url,
  variables: {
    title: article.title,
    description: article.text,
    author: article.author,
    url: article.url,
    date: article.publishedAt?.toISOString(),
  },
  trusted,
})

/** The articles of a feed, once each: edited later, an article does not come back. */
export const feed: TriggerReader<FeedTrigger> = {
  intervalMs: () => INTERVAL_MS,
  once: true,
  async read(trigger, ctx) {
    const articles = await readFeed(trigger.url)
    // The feeds start with their latest article: handled in the order they came out.
    return articles.reverse().map((article) => {
      const key = articleKey(trigger.url, article)
      const { publishedAt } = article
      const past = publishedAt && publishedAt <= ctx.now ? publishedAt : undefined
      return {
        key,
        // A date to come says nothing of when the article appeared.
        bornAt: past?.toISOString(),
        // An old article comes back when another leaves the feed. The dates are loose (a day
        // without its time, the day of the draft): one of the last day may well be new.
        at: past && new Date(past.getTime() + DAY_MS).toISOString(),
        matches: async () => matchesKeywords(`${article.title}\n${article.text}`, trigger),
        event: async () => feedEvent(key, article, triggerSpec('feed').trusted(trigger)),
      }
    })
  },
}
