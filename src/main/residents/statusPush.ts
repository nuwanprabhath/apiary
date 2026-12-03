import type { ResidentStatus } from '@shared/domain/residents'

const STATUS_COALESCE_MS = 50
/** How often a working resident's progress is re-read. */
const PROGRESS_POLL_MS = 2000

/**
 * Sends `residentsChanged` once things settle, and only when a status really changed. While a
 * working resident reports progress, which changes with no event (a file its program writes), it
 * also re-reads the statuses every `PROGRESS_POLL_MS`.
 */
export class StatusPush {
  private timer: NodeJS.Timeout | null = null
  private progressTimer: NodeJS.Timeout | null = null
  private last = ''

  constructor(private readonly deps: {
    list: () => ResidentStatus[]
    /** Whether this resident's kind reports progress. */
    reportsProgress: (id: string) => boolean
    send: (statuses: ResidentStatus[]) => void
  }) {}

  changed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null
      const statuses = this.deps.list()
      this.watchProgress(statuses)
      const key = JSON.stringify(statuses)
      if (key === this.last) return
      this.last = key
      this.deps.send(statuses)
    }, STATUS_COALESCE_MS)
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    if (this.progressTimer !== null) clearTimeout(this.progressTimer)
  }

  private watchProgress(statuses: readonly ResidentStatus[]): void {
    const reporting = statuses.some((s) => s.state === 'working' && this.deps.reportsProgress(s.id))
    if (!reporting || this.progressTimer !== null) return
    this.progressTimer = setTimeout(() => { this.progressTimer = null; this.changed() }, PROGRESS_POLL_MS)
  }
}
