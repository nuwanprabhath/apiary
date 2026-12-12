export interface Baseline {
  p90QueueMs: number
  medianRunMs: number
  at: number
}

export const TTL_MS = 6 * 3_600_000
const NO_HISTORY_TTL_MS = 30 * 60_000

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)
  return sorted[Math.max(0, idx)] ?? 0
}

/** Per job name: how long it usually queues and runs, from its recent successful runs. */
export class Baselines {
  /** Invalidated by: age over 6 h (TTL_MS); `warm` refetches a stale entry. */
  private readonly entries = new Map<string, Baseline>()
  /** Invalidated by: age over 30 min (NO_HISTORY_TTL_MS); a job with no runs yet is not reloaded every poll. */
  private readonly empty = new Map<string, number>()

  /** `load` returns `[queueMs[], runMs[]]` for the job's last successful runs. */
  constructor(
    private readonly load: (project: string, job: string) => Promise<number[][]>,
    private readonly now: () => number,
  ) {}

  get(project: string, job: string): Baseline | null {
    return this.entries.get(`${project}\u0000${job}`) ?? null
  }

  async warm(project: string, job: string): Promise<void> {
    const key = `${project}\u0000${job}`
    const have = this.entries.get(key)
    if (have !== undefined && this.now() - have.at < TTL_MS) return
    const emptyAt = this.empty.get(key)
    if (emptyAt !== undefined && this.now() - emptyAt < NO_HISTORY_TTL_MS) return
    const [queue = [], run = []] = await this.load(project, job)
    if (queue.length === 0 && run.length === 0) {
      this.empty.set(key, this.now())
      return
    }
    this.empty.delete(key)
    const q = [...queue].sort((a, b) => a - b)
    const r = [...run].sort((a, b) => a - b)
    this.entries.set(key, { p90QueueMs: percentile(q, 0.9) * 1000, medianRunMs: percentile(r, 0.5) * 1000, at: this.now() })
  }
}
