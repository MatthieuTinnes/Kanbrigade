import type { Locale, PushMessage, ServerEvent, Settings, Ticket } from '@kanbrigade/shared'

type Texts = {
  question: (role: string) => string
  prCreated: string
  prMerged: string
  ciFailed: string
  apkReady: string
  reviewDone: string
  test: { title: string; body: string }
}

const TEXTS: Record<Locale, Texts> = {
  fr: {
    question: (role) => `question de l’agent ${role}`,
    prCreated: 'pull request créée',
    prMerged: 'pull request fusionnée',
    ciFailed: 'CI échouée',
    apkReady: 'APK prêt à tester',
    reviewDone: 'review terminée',
    test: {
      title: 'Kanbrigade',
      body: 'Les notifications arrivent bien sur cet appareil.',
    },
  },
  en: {
    question: (role) => `question from the ${role} agent`,
    prCreated: 'pull request created',
    prMerged: 'pull request merged',
    ciFailed: 'CI failed',
    apkReady: 'APK ready to test',
    reviewDone: 'review done',
    test: {
      title: 'Kanbrigade',
      body: 'Notifications reach this device.',
    },
  },
}

export const ticketPath = (projectId: string, ticketId: number) =>
  `/p/${encodeURIComponent(projectId)}/tickets/${ticketId}`

/** The message a user's devices get for an event, or undefined if they don't want it. */
export function eventMessage(event: ServerEvent, settings: Settings): PushMessage | undefined {
  const on = settings.notifyOn
  const text = TEXTS[settings.language]
  const about = (projectId: string, ticketId: number, what: string) => ({
    title: `#${ticketId} · ${what}`,
    url: ticketPath(projectId, ticketId),
    tag: `${event.type}:${projectId}:${ticketId}`,
  })
  switch (event.type) {
    case 'agent.question': {
      if (!on.question) return undefined
      const { question } = event
      const role = settings.agentProfiles.find((p) => p.id === question.role)?.name ?? question.role
      return {
        ...about(question.projectId, question.ticketId, text.question(role)),
        body: question.question,
        // Each question stays until it is answered, even if another one follows.
        tag: `question:${question.id}`,
      }
    }
    case 'pr.created':
      return on.pr
        ? { ...about(event.projectId, event.ticketId, text.prCreated), body: event.url }
        : undefined
    case 'pr.merged':
      return on.pr
        ? { ...about(event.projectId, event.ticketId, text.prMerged), body: event.ticketTitle }
        : undefined
    case 'ci.failed':
      return on.ciFailed
        ? {
            ...about(event.projectId, event.ticketId, text.ciFailed),
            body: `${event.ticketTitle}${event.checks.length ? ` — ${event.checks.join(', ')}` : ''}`,
          }
        : undefined
    case 'apk.ready':
      return on.apk
        ? { ...about(event.projectId, event.ticketId, text.apkReady), body: event.ticketTitle }
        : undefined
    case 'review.done':
      return on.review
        ? {
            ...about(event.review.projectId, event.review.ticketId, text.reviewDone),
            body: event.review.summary,
          }
        : undefined
    default:
      return undefined
  }
}

/** A ticket that arrived in another column: `column` is the title shown on the board. */
export function moveMessage(
  projectId: string,
  ticket: Ticket,
  column: string,
  settings: Settings,
): PushMessage | undefined {
  if (!settings.notifyOn.ticketMoved) return undefined
  return {
    title: `#${ticket.id} ${ticket.title}`,
    body: `→ ${column}`,
    url: ticketPath(projectId, ticket.id),
    tag: `ticket.moved:${projectId}:${ticket.id}`,
  }
}

export function testMessage(locale: Locale): PushMessage {
  return { ...TEXTS[locale].test, url: '/settings#notif', tag: 'test' }
}
