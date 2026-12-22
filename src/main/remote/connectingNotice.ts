/**
 * The hosts a connect has been running to for longer than a moment, so the windows can say so.
 * `announce` gets the whole list each time it changes; a quick connect is never named.
 */
export class ConnectingNotice {
  private readonly shown = new Set<string>()

  constructor(private readonly delayMs: number, private readonly announce: (hosts: string[]) => void) {}

  /** Watches the attempt on `host`; call the returned function once it has succeeded or failed. */
  start(host: string): () => void {
    const timer = setTimeout(() => {
      this.shown.add(host)
      this.announce([...this.shown])
    }, this.delayMs)
    return () => {
      clearTimeout(timer)
      if (this.shown.delete(host)) this.announce([...this.shown])
    }
  }
}
