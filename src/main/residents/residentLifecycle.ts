import { isOnDuty } from '@shared/residentSchedule'
import { launchKey } from './residentCreate'
import { dueTimes, type DueView } from './residentDue'
import type { Resident } from './residentStatus'

/** Off duty, a resident's idle claude is stopped after this long. */
export const IDLE_STOP_MS = 20 * 60 * 1000
/** A sleep or a clock change can leave the boundary timer late; this re-check bounds how late. */
const RECHECK_MS = 5 * 60 * 1000

export type LifecycleStep = 'stop' | 'start' | 'none'

export type LifecycleView = Pick<Resident, 'config' | 'holds' | 'launchedAs'> & {
  chat: Pick<Resident['chat'], 'running' | 'busy' | 'lastActive'>
}

/**
 * What a resident's claude should do now, read from its current config. `stop`: it is running and
 * not busy, and it is turned off, was launched with settings that have changed since, or is off
 * duty and idle past `IDLE_STOP_MS` with nothing holding it awake. `start`: it is on, on duty and
 * not running. A busy claude is never stopped here; the next reconcile looks again.
 */
export function lifecycleStep(r: LifecycleView, now: Date): LifecycleStep {
  const { config, chat } = r
  const onDuty = isOnDuty(config.schedule, now)
  const idleTooLong = r.holds.length === 0 && now.getTime() - chat.lastActive >= IDLE_STOP_MS
  const stale = r.launchedAs !== null && r.launchedAs !== launchKey(config)
  if (chat.running && !chat.busy && (!config.enabled || stale || (!onDuty && idleTooLong))) return 'stop'
  if (config.enabled && onDuty && !chat.running) return 'start'
  return 'none'
}

/** The service's one boundary timer and its periodic re-check; both call `reconcile`. */
export class ResidentClock {
  private timer: NodeJS.Timeout | null = null
  private recheck: NodeJS.Timeout | null = null

  constructor(private readonly reconcile: () => void) {}

  startRecheck(): void {
    this.recheck = setInterval(() => { this.reconcile() }, RECHECK_MS)
  }

  /** One timer, to the earliest schedule boundary, idle stop or cycle. */
  arm(residents: Iterable<DueView>, now: Date): void {
    this.clearTimer()
    const due = dueTimes(residents, now, IDLE_STOP_MS)
    if (due.length === 0) return
    const wait = Math.max(1000, Math.min(...due) - now.getTime())
    this.timer = setTimeout(() => { this.reconcile() }, Math.min(wait, RECHECK_MS))
  }

  stop(): void {
    this.clearTimer()
    if (this.recheck !== null) clearInterval(this.recheck)
    this.recheck = null
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
