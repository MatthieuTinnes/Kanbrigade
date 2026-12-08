/**
 * Keeps a store's entries from going back in time. The WebSocket events and the HTTP responses
 * race: a response the server computed before a change can reach the browser after that change's
 * event (a project list fetched while the clone fails, say), and applying it would bring back the
 * older state for good.
 *
 * Every change applied to an entry is numbered. A request takes a marker before it is sent, and its
 * response only updates the entries no change reached since: what the server sends in a response
 * is at least as recent as the events received before the request left, and an event received
 * after it is at least as recent as the response, since the server emits each event after its
 * change and in order on the one socket.
 */
export class Freshness {
  #seq = 0
  readonly #changed = new Map<string, number>()

  /** Marks the entry as just changed: a server event applied, or an accepted response. */
  touch(key: string) {
    this.#changed.set(key, ++this.#seq)
  }

  /** Marker to take right before sending a request. */
  mark(): number {
    return this.#seq
  }

  /** The entry changed after `mark`: a response to that request is older than the store. */
  changedSince(key: string, mark: number): boolean {
    return (this.#changed.get(key) ?? 0) > mark
  }

  /**
   * Whether a response to the request sent at `mark` may update the entry; if it may, it becomes
   * the entry's latest change.
   */
  accept(key: string, mark: number): boolean {
    if (this.changedSince(key, mark)) return false
    this.touch(key)
    return true
  }

  /**
   * Sends a request about one entry and applies its response, unless an event changed that entry
   * in the meantime. Returns the response either way.
   */
  async request<T>(
    send: () => Promise<T>,
    key: (value: T) => string,
    apply: (value: T) => void,
  ): Promise<T> {
    const mark = this.mark()
    const value = await send()
    if (this.accept(key(value), mark)) apply(value)
    return value
  }

  /**
   * Merges a full list fetched by the request sent at `mark` into the `current` entries: an entry
   * changed since keeps its current state, or stays removed; one added since stays; the others
   * follow the list, removals included.
   */
  merge<T>(current: T[], fetched: T[], key: (item: T) => string, mark: number): T[] {
    const live = new Map(current.map((item) => [key(item), item]))
    const listed = new Set<string>()
    const merged: T[] = []
    for (const item of fetched) {
      const k = key(item)
      listed.add(k)
      if (this.accept(k, mark)) merged.push(item)
      else if (live.has(k)) merged.push(live.get(k)!)
    }
    for (const [k, item] of live) {
      if (listed.has(k)) continue
      if (this.changedSince(k, mark)) merged.push(item)
      // Missing from the list: removed on the server.
      else this.touch(k)
    }
    return merged
  }
}
