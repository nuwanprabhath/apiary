import { clockTime } from '@shared/domain/remote'
import type { ResidentAttention } from '@shared/domain/residents'
import type { DeathCause } from '../exec/processIsolation'
import { log } from '../log/logger'
import type { NoteInput } from './residentDelegation'
import { Listeners } from './residentListeners'
import type { SlackControl } from './mcp/deskControl'

/** Restarts allowed per resident inside `RECOVERY_WINDOW_MS`: a resident that keeps eating memory is not restarted forever. */
export const RECOVERY_LIMIT = 3
export const RECOVERY_WINDOW_MS = 30 * 60_000
/** A breath before starting again, so memory the kill freed is not taken straight back by the restart. */
export const RESTART_DELAY_MS = 3000

/** A resident's claude was killed from outside, and whether Apiary started it again. `tooOften`: past `RECOVERY_LIMIT`, so not tried; otherwise `restarted` false means it may not run now (disabled). */
export interface ResidentRecovered { residentId: string; name: string; cause: DeathCause; restarted: boolean; tooOften: boolean; at: number }

export interface ResidentRecoveryDeps {
  now: () => number
  /** Tells the resident (starting its claude, resumed on its session) what happened. Throws when it may not run (disabled). */
  outside: { note(id: string, o: NoteInput): void }
  /** The Slack desk, null while it is stopped: a resident working for an open task gets its recovery as that task's (`slack` origin). */
  desk: () => { slack: Pick<SlackControl, 'servesOpenTask'> } | null
  setAttention: (id: string, attention: ResidentAttention) => void
  schedule?: (fn: () => void, ms: number) => void
}


const who = (cause: DeathCause): string => cause === 'memory'
  ? "the system's out-of-memory killer"
  : 'something outside Apiary (SIGKILL), most likely the system freeing memory'

/** The note a restarted resident gets: what was lost and what to do about it. */
export function recoveryNote(cause: DeathCause, at: number, attempt: number): string {
  return [
    `[Apiary memory] Your claude process was killed at ${clockTime(at)} by ${who(cause)}, and Apiary started you again (restart ${String(attempt)} of ${String(RECOVERY_LIMIT)} allowed in 30 minutes).`,
    'Everything that ran inside your process stopped with it: background tasks, subagents and shell commands.',
    'Check what you were in the middle of (open Slack tasks, the sessions you drive), resume it, and tell the owner in each affected task thread.',
    'Run heavy work (test suites, builds, several agents at once) in sessions of its own with start_session, so a memory kill takes that session and not you.',
  ].join('\n')
}

/**
 * Starts a resident again after the system killed its claude: once `RESTART_DELAY_MS` has passed,
 * a note tells it what happened (sending it starts the claude, resumed on its session). More than
 * `RECOVERY_LIMIT` kills inside the window and it stays stopped, with its attention saying why.
 */
export class ResidentRecovery {
  private readonly kills = new Map<string, number[]>()
  private readonly heard = new Listeners<[ResidentRecovered]>()
  private readonly schedule: (fn: () => void, ms: number) => void

  constructor(private readonly deps: ResidentRecoveryDeps) {
    this.schedule = deps.schedule ?? ((fn, ms) => { setTimeout(fn, ms) })
  }

  killed(id: string, name: string, cause: DeathCause): void {
    const at = this.deps.now()
    const recent = [...(this.kills.get(id) ?? []).filter((t) => at - t < RECOVERY_WINDOW_MS), at]
    this.kills.set(id, recent)
    if (recent.length > RECOVERY_LIMIT) {
      log.warn('residents', 'killed too often, not restarting', { resident: id, kills: recent.length })
      this.deps.setAttention(id, { count: 0, summary: `Killed for memory ${String(recent.length)} times in 30 minutes; not restarted` })
      this.report({ residentId: id, name, cause, restarted: false, tooOften: true, at })
      return
    }
    this.schedule(() => {
      let restarted = true
      try {
        const origin = this.deps.desk()?.slack.servesOpenTask(id) === true ? 'slack' : 'note'
        this.deps.outside.note(id, { label: 'Restarted after being killed for memory', text: recoveryNote(cause, at, recent.length), origin, relisted: true })
        log.info('residents', 'restarted after a kill', { resident: id, cause })
      } catch {
        restarted = false
        log.info('residents', 'not restarted after a kill: it may not run now', { resident: id })
      }
      this.report({ residentId: id, name, cause, restarted, tooOften: false, at })
    }, RESTART_DELAY_MS)
  }

  onRecovered(listener: (e: ResidentRecovered) => void): () => void { return this.heard.add(listener) }

  private report(e: ResidentRecovered): void {
    this.heard.emit(e)
  }
}
