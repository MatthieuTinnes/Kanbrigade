import type { Locale, TokenUsage } from '@kanbrigade/shared'
import { currentLocale, INTL_LOCALES, t } from '@/i18n'

/** `Intl` formats are costly to build: one per locale and options. */
const formats = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>()

function dateFormat(locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `date:${locale}:${JSON.stringify(options)}`
  let format = formats.get(key) as Intl.DateTimeFormat | undefined
  if (!format) {
    format = new Intl.DateTimeFormat(INTL_LOCALES[locale], options)
    formats.set(key, format)
  }
  return format
}

function numberFormat(locale: Locale, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `number:${locale}:${JSON.stringify(options)}`
  let format = formats.get(key) as Intl.NumberFormat | undefined
  if (!format) {
    format = new Intl.NumberFormat(INTL_LOCALES[locale], options)
    formats.set(key, format)
  }
  return format
}

const time = (date: Date, locale: Locale) =>
  dateFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)

/** "8 min ago", "2 h ago", "3 d ago" / « il y a 8 min ». */
export function timeAgo(iso: string | undefined, now = Date.now(), locale = currentLocale()) {
  if (!iso) return ''
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return t('format.justNow', {}, { locale })
  if (minutes < 60) return t('format.minutesAgo', { n: minutes }, { locale })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('format.hoursAgo', { n: hours }, { locale })
  return t('format.daysAgo', { n: Math.floor(hours / 24) }, { locale })
}

/** Time between two instants: "6 min", "1 h 12", "3 d 4 h". */
export function duration(
  from: string | undefined,
  to?: string,
  now = Date.now(),
  locale = currentLocale(),
): string {
  if (!from) return '—'
  const minutes = Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 60_000))
  if (minutes < 1) return t('format.lessThanAMinute', {}, { locale })
  if (minutes < 60) return t('format.minutes', { n: minutes }, { locale })
  const rest = minutes % 60
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) {
    return t('format.daysHours', { d: Math.floor(hours / 24), h: hours % 24 }, { locale })
  }
  return rest
    ? t('format.hoursMinutes', { h: hours, m: String(rest).padStart(2, '0') }, { locale })
    : t('format.hours', { h: hours }, { locale })
}

/** "23:12" today, "yesterday 18:10", else "Oct 12 18:10". */
export function clock(iso: string | undefined, now = new Date(), locale = currentLocale()): string {
  if (!iso) return '—'
  const date = new Date(iso)
  const hour = time(date, locale)
  const day = (d: Date) => d.toDateString()
  if (day(date) === day(now)) return hour
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (day(date) === day(yesterday)) return t('format.yesterday', { time: hour }, { locale })
  return `${dateFormat(locale, { day: 'numeric', month: 'short' }).format(date)} ${hour}`
}

/** Date of a list entry: "23:12" today, "yesterday", "Mon" this week, else "Oct 12". */
export function shortDate(iso: string, now = new Date(), locale = currentLocale()): string {
  const date = new Date(iso)
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(date)) / 86_400_000)
  if (days <= 0) return time(date, locale)
  if (days === 1) return t('format.yesterdayShort', {}, { locale })
  if (days < 7) return dateFormat(locale, { weekday: 'short' }).format(date)
  return dateFormat(locale, { day: 'numeric', month: 'short' }).format(date)
}

/** Separator of a thread's days: "Today", "Yesterday", else "Tuesday, November 3". */
export function dayLabel(iso: string, now = new Date(), locale = currentLocale()): string {
  const date = new Date(iso)
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(date)) / 86_400_000)
  if (days === 0) return t('format.today', {}, { locale })
  if (days === 1) return t('format.yesterdayDay', {}, { locale })
  const label = dateFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  }).format(date)
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** "Oct 12, 2026 at 18:10": full date and time. */
export function dateTime(iso: string, locale = currentLocale()): string {
  const date = new Date(iso)
  const day = dateFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
  return t('format.dateAtTime', { date: day, time: time(date, locale) }, { locale })
}

/** "$0.25", "< $0.01" / « 0,25 $ » ; "—" when the harness gives no cost. */
export function usd(amount: number | undefined, locale = currentLocale()): string {
  if (amount === undefined) return '—'
  const format = numberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
  })
  if (amount > 0 && amount < 0.005) return `< ${format.format(0.01)}`
  return format.format(amount)
}

/** "950", "12.3k", "1.2M" / « 12,3k ». */
export function tokenCount(n: number, locale = currentLocale()): string {
  if (n < 1000) return String(n)
  const [value, unit] = n < 1_000_000 ? [n / 1000, 'k'] : [n / 1_000_000, 'M']
  return `${numberFormat(locale, { maximumFractionDigits: 1 }).format(value)}${unit}`
}

/**
 * Tokens sent to the model: the harnesses count the non-cached input apart from the cache reads
 * and writes, yet all of them make up the prompt.
 */
export function promptTokens(usage: TokenUsage): number {
  return usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0)
}

/** Whether the harness reports cache tokens. */
export function hasCache(usage: TokenUsage): boolean {
  return usage.cacheRead !== undefined || usage.cacheWrite !== undefined
}

/** "12.3k ↓ / 4.1k ↑": prompt then output; "—" when the harness gives no usage. */
export function tokens(usage: TokenUsage | undefined, locale = currentLocale()): string {
  if (!usage) return '—'
  return `${tokenCount(promptTokens(usage), locale)} ↓ / ${tokenCount(usage.output, locale)} ↑`
}

/** Details of the tokens, one line per known kind, for a tooltip. */
export function tokenDetails(usage: TokenUsage | undefined, locale = currentLocale()): string {
  if (!usage) return ''
  const n = (value: number) => numberFormat(locale, {}).format(value)
  const cache: [string, number | undefined][] = hasCache(usage)
    ? [
        ['format.tokens.uncached', usage.input],
        ['format.tokens.cacheRead', usage.cacheRead],
        ['format.tokens.cacheWrite', usage.cacheWrite],
      ]
    : []
  const lines: [string, number | undefined][] = [
    ['format.tokens.input', promptTokens(usage)],
    ...cache,
    ['format.tokens.output', usage.output],
    ['format.tokens.thought', usage.thought],
  ]
  return lines
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => t(key, { n: n(value!) }, { locale }))
    .join('\n')
}

/** "1.4k uncached · 80.3M cache read · 1.8M cache written"; "" without cache tokens. */
export function promptDetail(usage: TokenUsage, locale = currentLocale()): string {
  if (!hasCache(usage)) return ''
  return t(
    'format.tokens.promptDetail',
    {
      uncached: tokenCount(usage.input, locale),
      read: tokenCount(usage.cacheRead ?? 0, locale),
      written: tokenCount(usage.cacheWrite ?? 0, locale),
    },
    { locale },
  )
}

/** "12.4 MB", "3.1 GB" / « 12,4 Mo », « 3,1 Go ». */
export function fileSize(bytes: number, locale = currentLocale()): string {
  const mb = bytes / 1024 / 1024
  if (mb < 1) return t('format.kilobytes', { n: Math.ceil(bytes / 1024) }, { locale })
  const format = numberFormat(locale, { maximumFractionDigits: 1 })
  if (mb >= 1024) return t('format.gigabytes', { n: format.format(mb / 1024) }, { locale })
  return t('format.megabytes', { n: format.format(mb) }, { locale })
}

/** "42 %" / « 42 % » from a ratio; "—" when there is nothing to share. */
export function percent(ratio: number, locale = currentLocale()): string {
  if (!Number.isFinite(ratio)) return '—'
  return numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(ratio)
}

/** "Oct 12" for a `YYYY-MM-DD` day, whatever the time zone of the browser. */
export function dayShort(day: string, locale = currentLocale()): string {
  return dateFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )
}
