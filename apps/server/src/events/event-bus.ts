import { EventEmitter } from 'node:events'
import type { ServerEvent } from '@kanbrigade/shared'

type Listener = (event: ServerEvent) => void

/** In-memory event bus; every module publishes here. */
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
