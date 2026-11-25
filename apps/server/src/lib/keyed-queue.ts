/**
 * Runs tasks one at a time per key, in call order; tasks of different keys run in parallel.
 * A failed task does not stop the next ones. A key is forgotten once its queue is empty.
 */
export class KeyedQueue {
  readonly #queues = new Map<string, Promise<unknown>>()

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (this.#queues.get(key) ?? Promise.resolve()).then(task)
    const done = result.catch(() => undefined)
    this.#queues.set(key, done)
    void done.then(() => {
      if (this.#queues.get(key) === done) this.#queues.delete(key)
    })
    return result
  }
}
