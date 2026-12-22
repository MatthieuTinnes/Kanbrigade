import type { Locale, ReviewRemark } from '@kanbrigade/shared'

/**
 * Invisible mark of everything Kanbrigade writes on the forge: it posts with the account of the
 * project's owner, whose own comments it must still obey.
 */
const MARKER = '<!-- kanbrigade -->'

/** Below the limits of the forges (65,536 characters on GitHub). */
const MAX_LENGTH = 60_000

/** The text without the lines it quotes from someone else. */
export const withoutQuotes = (body: string) =>
  body
    .split('\n')
    .filter((line) => !/^\s*>/.test(line))
    .join('\n')

export const isOwnComment = (body: string) => withoutQuotes(body).includes(MARKER)

interface ForgeTexts {
  source(url: string): string
  reviewTitle(blocking: number): string
  levels: Record<ReviewRemark['level'], string>
  outdated(sha: string): string
  footer(profile: string): string
}

const TEXTS: Record<Locale, ForgeTexts> = {
  fr: {
    source: (url) => `Source : ${url}`,
    reviewTitle: (n) =>
      n
        ? `**Review de Kanbrigade** : ${n} remarque${n > 1 ? 's' : ''} bloquante${n > 1 ? 's' : ''}.`
        : '**Review de Kanbrigade** : aucune remarque bloquante.',
    levels: { bloquant: 'Bloquant', suggestion: 'Suggestions', question: 'Questions' },
    outdated: (sha) =>
      `⚠️ Review dépassée : elle porte sur le commit ${sha}, d'autres sont arrivés depuis.`,
    footer: (profile) => `Publié par Kanbrigade (profil ${profile}).`,
  },
  en: {
    source: (url) => `Source: ${url}`,
    reviewTitle: (n) =>
      n
        ? `**Kanbrigade review**: ${n} blocking remark${n > 1 ? 's' : ''}.`
        : '**Kanbrigade review**: no blocking remark.',
    levels: { bloquant: 'Blocking', suggestion: 'Suggestions', question: 'Questions' },
    outdated: (sha) => `⚠️ Outdated review: it is about commit ${sha}, others came since.`,
    footer: (profile) => `Published by Kanbrigade (profile ${profile}).`,
  },
}

/** A text to publish, signed and marked. */
export function published(text: string, profile: string, locale: Locale): string {
  const body = text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text
  // First: a long text left unclosed (a code block) cannot hide it.
  return `${MARKER}\n${body.trim()}\n\n---\n_${TEXTS[locale].footer(profile)}_`
}

/** A review to publish: its summary, then its remarks by level, the blocking ones first. */
export function reviewBody(
  review: { summary: string; remarks: readonly ReviewRemark[] },
  /** Commit reviewed, when others came since. */
  outdatedSha: string | undefined,
  profile: string,
  locale: Locale,
): string {
  const texts = TEXTS[locale]
  const blocking = review.remarks.filter((r) => r.level === 'bloquant').length
  const parts = [texts.reviewTitle(blocking)]
  if (outdatedSha) parts.push(texts.outdated(outdatedSha.slice(0, 7)))
  parts.push(review.summary.trim())
  for (const level of ['bloquant', 'suggestion', 'question'] as const) {
    const remarks = review.remarks.filter((r) => r.level === level)
    if (!remarks.length) continue
    const lines = remarks.map((r) => `- ${r.file ? `\`${r.file}\` — ` : ''}${r.text.trim()}`)
    parts.push([`### ${texts.levels[level]}`, ...lines].join('\n'))
  }
  return published(parts.join('\n\n'), profile, locale)
}

/** Body of a ticket created from an event: what it says and asks, then a link to its source. */
export const ticketBody = (request: string, url: string | undefined, locale: Locale) =>
  url ? `${request}\n\n${TEXTS[locale].source(url)}` : request
