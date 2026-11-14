import { findColumn, type PushMessage } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { eventAudience, type AudienceLookups } from '../events/audience.js'
import type { EventBus } from '../events/event-bus.js'
import type { ProjectService } from '../projects/project-service.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import { eventMessage, moveMessage } from './messages.js'
import type { PushService } from './push-service.js'

/**
 * Turns the platform's events into Web Push notifications: each goes to the devices of the
 * owner of the event's project, if their settings (`notifyOn`) ask for it, in their language.
 */
export class PushNotifier {
  constructor(
    events: EventBus,
    tickets: TicketService,
    private readonly projects: ProjectService,
    private readonly settings: SettingsService,
    private readonly push: PushService,
    private readonly audience: AudienceLookups,
    private readonly log: FastifyBaseLogger,
  ) {
    events.subscribe((event) => {
      const owner = eventAudience(event, audience)
      if (typeof owner !== 'string') return
      this.#send(owner, eventMessage(event, this.settings.forUser(owner)))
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
    this.push.notify(userId, message).catch((error: unknown) => {
      this.log.warn({ err: error }, 'Web Push notifications not sent')
    })
  }
}
