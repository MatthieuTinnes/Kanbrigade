import { Cron } from 'croner'
import type { ScheduleTrigger } from './automation.js'

export function isTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
    return timezone !== ''
  } catch {
    return false
  }
}

/** Five-field cron expression that has a next date. */
export function isCron(expression: string): boolean {
  if (expression.trim().split(/\s+/).length !== 5) return false
  try {
    return new Cron(expression, { paused: true }).nextRun() !== null
  } catch {
    return false
  }
}

/** Cron expression of a schedule, whatever the way its frequency is given. */
export function scheduleCron(trigger: ScheduleTrigger): string {
  if (trigger.frequency === 'cron') return trigger.cron
  const [hour, minute] = trigger.time.split(':').map(Number)
  const at = `${minute} ${hour}`
  if (trigger.frequency === 'daily') return `${at} * * *`
  if (trigger.frequency === 'monthly') return `${at} ${trigger.day} * *`
  return `${at} * * ${trigger.weekday % 7}`
}

/** The next `count` dates of a schedule after `from`; none when it is invalid. */
export function nextDates(trigger: ScheduleTrigger, from: Date, count: number): Date[] {
  if (!isTimezone(trigger.timezone)) return []
  const cron = scheduleCron(trigger)
  if (!isCron(cron)) return []
  return new Cron(cron, { timezone: trigger.timezone, paused: true }).nextRuns(count, from)
}
