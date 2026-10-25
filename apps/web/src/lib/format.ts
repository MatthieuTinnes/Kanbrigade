const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const dateFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
const dateYearFormat = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const usdFormat = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** « il y a 8 min », « il y a 2 h », « il y a 3 j ». */
export function timeAgo(iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'à l’instant'
  if (minutes < 60) return `il y a ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `il y a ${hours} h`
  return `il y a ${Math.floor(hours / 24)} j`
}

/** Durée entre deux instants : « 6 min », « 1 h 12 ». */
export function duration(from: string | undefined, to?: string, now = Date.now()): string {
  if (!from) return '—'
  const minutes = Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 60_000))
  if (minutes < 1) return '< 1 min'
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}`
}

/** « 23:12 » aujourd'hui, « hier 18:10 », sinon « 12 oct. 18:10 ». */
export function clock(iso: string | undefined, now = new Date()): string {
  if (!iso) return '—'
  const date = new Date(iso)
  const time = timeFormat.format(date)
  const day = (d: Date) => d.toDateString()
  if (day(date) === day(now)) return time
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (day(date) === day(yesterday)) return `hier ${time}`
  return `${dateFormat.format(date)} ${time}`
}

/** « 12 oct. 2026 à 18:10 » : date et heure complètes. */
export function dateTime(iso: string): string {
  const date = new Date(iso)
  return `${dateYearFormat.format(date)} à ${timeFormat.format(date)}`
}

/** « 0,25 $ », « < 0,01 $ » ; « — » quand le harnais ne donne pas de coût. */
export function usd(amount: number | undefined): string {
  if (amount === undefined) return '—'
  if (amount > 0 && amount < 0.005) return '< 0,01 $'
  return `${usdFormat.format(amount)} $`
}

export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n > 1 ? pluralForm : singular}`
}
