/**
 * Shares one running call among everyone who asks for the same key before it ends.
 * Invalidated by: settling (the entry is removed when the call ends, success or failure).
 */
export class InFlight<T> {
  private readonly running = new Map<string, Promise<T>>()

  run(key: string, start: () => Promise<T>): Promise<T> {
    const existing = this.running.get(key)
    if (existing !== undefined) return existing
    const call: Promise<T> = start().finally(() => {
      if (this.running.get(key) === call) this.running.delete(key)
    })
    this.running.set(key, call)
    return call
  }
}
