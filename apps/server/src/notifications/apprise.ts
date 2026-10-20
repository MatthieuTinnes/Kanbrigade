import type { ServerEvent } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { EventBus } from '../events/event-bus.js'
import type { SettingsService } from '../settings/settings-service.js'

interface Notification {
  title: string
  body: string
  type: 'info' | 'success' | 'warning' | 'failure'
}

/**
 * Notifications via un serveur Apprise API self-hosted : soit des URLs Apprise
 * envoyées à chaque appel (sans état), soit une configuration enregistrée sous une clé.
 */
export class AppriseNotifier {
  constructor(
    events: EventBus,
    private readonly settings: SettingsService,
    private readonly log: FastifyBaseLogger,
  ) {
    events.subscribe((event) => void this.#handle(event))
  }

  async #handle(event: ServerEvent) {
    const settings = this.settings.get()
    if (!settings.appriseUrl || (!settings.appriseUrls && !settings.appriseKey)) return
    const notification = this.#format(event, settings.notifyOn, settings.publicUrl)
    if (!notification) return
    const base = settings.appriseUrl.replace(/\/+$/, '')
    const stateless = Boolean(settings.appriseUrls)
    try {
      const response = await fetch(
        stateless ? `${base}/notify/` : `${base}/notify/${encodeURIComponent(settings.appriseKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...notification,
            format: 'text',
            ...(stateless && { urls: settings.appriseUrls }),
          }),
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (!response.ok) {
        this.log.warn({ status: response.status }, 'notification Apprise refusée')
      }
    } catch (error) {
      this.log.warn({ err: error }, 'notification Apprise non envoyée')
    }
  }

  #format(
    event: ServerEvent,
    on: ReturnType<SettingsService['get']>['notifyOn'],
    publicUrl: string,
  ): Notification | undefined {
    switch (event.type) {
      case 'agent.question':
        return on.question
          ? {
              title: `#${event.question.ticketId} · question de l’agent ${event.question.role}`,
              body: event.question.question,
              type: 'warning',
            }
          : undefined
      case 'pr.created':
        return on.pr
          ? { title: `#${event.ticketId} · pull request créée`, body: event.url, type: 'success' }
          : undefined
      case 'pr.merged':
        return on.pr
          ? {
              title: `#${event.ticketId} · pull request fusionnée`,
              body: event.ticketTitle,
              type: 'success',
            }
          : undefined
      case 'ci.failed':
        return on.ciFailed
          ? {
              title: `#${event.ticketId} · CI échouée`,
              body: `${event.ticketTitle}${event.checks.length ? ` — ${event.checks.join(', ')}` : ''}\n${event.url}`,
              type: 'failure',
            }
          : undefined
      case 'apk.ready':
        return on.apk
          ? {
              title: `#${event.ticketId} · APK prêt à tester`,
              body: publicUrl
                ? `${event.ticketTitle}\n${publicUrl.replace(/\/+$/, '')}${event.downloadPath}`
                : event.ticketTitle,
              type: 'success',
            }
          : undefined
      case 'review.done':
        return on.review
          ? {
              title: `#${event.review.ticketId} · review terminée`,
              body: event.review.summary,
              type: 'info',
            }
          : undefined
      case 'ticket.updated':
        return on.ticketMoved
          ? {
              title: `#${event.ticket.id} ${event.ticket.title}`,
              body: `→ ${event.ticket.status}`,
              type: 'info',
            }
          : undefined
      default:
        return undefined
    }
  }
}
