import { EventEmitter } from 'node:events'
import type { ServerEvent } from '@kanbrigade/shared'

type Listener = (event: ServerEvent) => void

/** Bus d'événements en mémoire ; tous les modules publient ici. */
export class EventBus {
  readonly #emitter = new EventEmitter().setMaxListeners(0)

  publish(event: ServerEvent): void {
    this.#emitter.emit('event', event)
  }

  subscribe(listener: Listener): () => void {
    this.#emitter.on('event', listener)
    return () => this.#emitter.off('event', listener)
  }
}
