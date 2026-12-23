import type {
  AutomationNotice,
  AutomationNotify,
  Locale,
  PushMessage,
  RunSubject,
  ServerEvent,
  Settings,
  Ticket,
} from '@kanbrigade/shared'

type Result = Extract<ServerEvent, { type: 'automation.notice' }>['result']

type Texts = {
  question: (role: string) => string
  prCreated: string
  prMerged: string
  ciFailed: string
  apkReady: string
  reviewDone: string
  automation: Record<Exclude<AutomationNotice, 'done'>, string>
  done: (result: Result | undefined) => string
  test: { title: string; body: string }
  webhookTest: string
}

/** The tickets the agent created, after the result. */
const ticketsFr = (n = 0) => (n ? `, ${n} ${n > 1 ? 'tickets créés' : 'ticket créé'}` : '')
const ticketsEn = (n = 0) => (n ? `, ${n} ${n > 1 ? 'tickets' : 'ticket'} created` : '')

const TEXTS: Record<Locale, Texts> = {
  fr: {
    question: (role) => `question de l’agent ${role}`,
    prCreated: 'pull request créée',
    prMerged: 'pull request fusionnée',
    ciFailed: 'CI échouée',
    apkReady: 'APK prêt à tester',
    reviewDone: 'review terminée',
    automation: {
      approval: 'merge à valider',
      merged: 'PR mergée',
      failed: 'échec',
      limit: 'limite du jour atteinte',
    },
    done: (result) => {
      switch (result?.code) {
        case 'nothingToChange':
          return 'rien à changer'
        case 'pullRequestOpened':
          return 'pull request créée'
        case 'pushed':
          return 'commits poussés'
        case 'reviewSubmitted':
        case 'reviewPublished':
        case 'reviewOutdated':
          return `review terminée${ticketsFr(result.tickets)}`
        case 'ticketCreated':
          return `ticket #${result.ticketId} créé`
        case 'ticketMoved':
          return `ticket #${result.ticketId} déplacé`
        default:
          return `terminé${ticketsFr(result?.tickets)}`
      }
    },
    test: {
      title: 'Kanbrigade',
      body: 'Les notifications arrivent bien sur cet appareil.',
    },
    webhookTest: 'Les notifications arrivent bien sur ce service.',
  },
  en: {
    question: (role) => `question from the ${role} agent`,
    prCreated: 'pull request created',
    prMerged: 'pull request merged',
    ciFailed: 'CI failed',
    apkReady: 'APK ready to test',
    reviewDone: 'review done',
    automation: {
      approval: 'merge to approve',
      merged: 'PR merged',
      failed: 'failed',
      limit: 'daily limit reached',
    },
    done: (result) => {
      switch (result?.code) {
        case 'nothingToChange':
          return 'nothing to change'
        case 'pullRequestOpened':
          return 'pull request created'
        case 'pushed':
          return 'commits pushed'
        case 'reviewSubmitted':
        case 'reviewPublished':
        case 'reviewOutdated':
          return `review done${ticketsEn(result.tickets)}`
        case 'ticketCreated':
          return `ticket #${result.ticketId} created`
        case 'ticketMoved':
          return `ticket #${result.ticketId} moved`
        default:
          return `done${ticketsEn(result?.tickets)}`
      }
    },
    test: {
      title: 'Kanbrigade',
      body: 'Notifications reach this device.',
    },
    webhookTest: 'Notifications reach this service.',
  },
}

const ticketPath = (projectId: string, ticketId: number) =>
  `/p/${encodeURIComponent(projectId)}/tickets/${ticketId}`

const automationsPath = (projectId: string) => `/p/${encodeURIComponent(projectId)}/automations`

/** Where a run without a ticket shows, and what names it. */
function runPlace(
  item: { projectId: string; ticketTitle: string; runId: string },
  subject: RunSubject,
) {
  if (subject.kind === 'ticket') {
    return { name: `#${subject.ticketId}`, url: ticketPath(item.projectId, subject.ticketId) }
  }
  const name = subject.kind === 'pr' ? `PR #${subject.number}` : item.ticketTitle
  return { name, url: `/runs/${item.runId}` }
}

/**
 * The message a user's devices and webhooks get for an event, or undefined if they don't want it.
 * `notify`: choices of the automation behind the event. Its own ones (not `settings`) replace the
 * user's for all its executions cause, the review or the merge of a ticket's pull request included.
 */
export function eventMessage(
  event: ServerEvent,
  settings: Settings,
  notify?: AutomationNotify,
): PushMessage | undefined {
  const on = settings.notifyOn
  const own =
    !notify || notify.mode === 'settings' ? undefined : notify.mode === 'none' ? [] : notify.on
  const text = TEXTS[settings.language]
  const about = (projectId: string, ticketId: number, what: string) => ({
    title: `#${ticketId} · ${what}`,
    url: ticketPath(projectId, ticketId),
    tag: `${event.type}:${projectId}:${ticketId}`,
  })
  switch (event.type) {
    case 'agent.question': {
      if (!(own ? own.includes('question') : on.question)) return undefined
      const { question } = event
      const role = settings.agentProfiles.find((p) => p.id === question.role)?.name ?? question.role
      const place = runPlace(question, question.subject)
      return {
        title: `${place.name} · ${text.question(role)}`,
        url: place.url,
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
      // Merged by an automation with its own choices: its notice tells it.
      return on.pr && !own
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
      // A review without a ticket is the result of an automation, read on its page.
      return on.review && !own && event.review.ticketId
        ? {
            ...about(event.review.projectId, event.review.ticketId, text.reviewDone),
            body: event.review.summary,
          }
        : undefined
    case 'automation.notice': {
      const { reason, result } = event
      const moment = reason === 'merged' ? 'done' : reason
      // The settings ask for the merges, not for every other result.
      const wanted = own ? own.includes(moment) : on.automation && reason !== 'done'
      if (!wanted) return undefined
      const what = reason === 'done' ? text.done(result) : text.automation[reason]
      const page = automationsPath(event.projectId)
      return {
        title: `${event.automationName} · ${what}`,
        body: event.title,
        url: event.executionId ? `${page}/executions/${event.executionId}` : page,
        tag: `automation:${event.executionId ?? `${event.projectId}:${event.automationName}`}`,
      }
    }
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

export function webhookTestMessage(locale: Locale): PushMessage {
  return { ...testMessage(locale), body: TEXTS[locale].webhookTest }
}
