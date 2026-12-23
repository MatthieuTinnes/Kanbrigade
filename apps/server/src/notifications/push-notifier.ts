import { findColumn, type PushMessage } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { AutomationService } from '../automations/automation-service.js'
import { eventAudience, type AudienceLookups } from '../events/audience.js'
import type { EventBus } from '../events/event-bus.js'
import type { ProjectService } from '../projects/project-service.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import { eventMessage, moveMessage } from './messages.js'

/** Where the notifications of a user go: their devices, their webhooks. */
export interface NotificationChannel {
  notify(userId: string, message: PushMessage): Promise<unknown>
}

/**
 * Turns the platform's events into notifications: each goes to the devices (Web Push) and the
 * webhooks of the owner of the event's project, in their language, if their settings (`notifyOn`)
 * ask for it, or the automation behind the event when it has its own choices.
 */
export class PushNotifier {
  constructor(
    events: EventBus,
    tickets: TicketService,
    private readonly projects: ProjectService,
    private readonly settings: SettingsService,
    automations: Pick<AutomationService, 'notifyOf'>,
    private readonly channels: NotificationChannel[],
    private readonly audience: AudienceLookups,
    private readonly log: FastifyBaseLogger,
  ) {
    events.subscribe((event) => {
      const owner = eventAudience(event, audience)
      if (typeof owner !== 'string') return
      const settings = this.settings.forUser(owner)
      this.#send(owner, eventMessage(event, settings, automations.notifyOf(event)))
    })
    // A move, not a creation nor an edit of the ticket.
    tickets.onStatusChange((projectId, ticket, previous) => {
      if (!previous || previous.status === ticket.status) return
      const owner = this.audience.ownerOf(projectId)
      if (!owner) return
      const column = findColumn(this.projects.get(projectId).workflow, ticket.status)
      const title = column?.title.trim() || ticket.status
      this.#send(owner, moveMessage(projectId, ticket, title, this.settings.forUser(owner)))
    })
  }

  #send(userId: string, message: PushMessage | undefined) {
    if (!message) return
    for (const channel of this.channels) {
      channel.notify(userId, message).catch((error: unknown) => {
        this.log.warn({ err: error }, 'notifications not sent')
      })
    }
  }
}
