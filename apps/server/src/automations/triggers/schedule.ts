import { nextDates, type ScheduleTrigger } from '@kanbrigade/shared'
import type { AutomationEvent } from '../event.js'
import type { TriggerReader } from './types.js'

/** Dates looked at after a stop: a cron of every minute stays cheap to read. */
const MAX_DATES = 1000
/** A date read later than this was missed too: the server slept. */
const GRACE_MS = 10 * 60_000

function scheduleEvent(name: string, date: Date): AutomationEvent {
  const iso = date.toISOString()
  return { key: `schedule:${iso}`, title: name, variables: { date: iso }, trusted: true }
}

/** Every date since the last read. */
export const schedule: TriggerReader<ScheduleTrigger> = {
  intervalMs: () => 0,
  async read(trigger, ctx) {
    const from = ctx.since ? new Date(ctx.since) : ctx.now
    return nextDates(trigger, from, MAX_DATES)
      .filter((date) => date <= ctx.now)
      .map((date) => ({
        key: `schedule:${date.toISOString()}`,
        missed: date < ctx.upSince || ctx.now.getTime() - date.getTime() > GRACE_MS,
        matches: async () => true,
        event: async () => scheduleEvent(ctx.name, date),
      }))
  },
  launch: (ctx) => scheduleEvent(ctx.name, ctx.now),
}
