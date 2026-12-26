/** What becomes of an agent that takes too long. */

/** `work`, or a rejection saying `late` once `ms` have passed; the work itself goes on. */
export async function inTime<T>(work: Promise<T>, ms: number, late: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error(late)) }, ms) })
  try {
    return await Promise.race([work, tooLate])
  } finally {
    clearTimeout(timer)
  }
}

/** How long an agent has said nothing, for a turn that waits on it alone. */
export class SilenceWatch {
  private timer: NodeJS.Timeout | null = null
  private lastHeardMs = 0

  constructor(private readonly limitMs: number, private readonly now: () => number) {}

  heard(): void {
    this.lastHeardMs = this.now()
  }

  /** Calls `late` once the silence is worth saying. `expectedAt`: the agent has said that it waits until then. */
  watch(expectedAt: number | null, late: (since: number) => void): void {
    this.stop()
    const announced = expectedAt === null ? 0 : Math.max(0, expectedAt - this.now())
    this.timer = setTimeout(() => { late(this.lastHeardMs) }, announced + this.limitMs)
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
