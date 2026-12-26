import type { SessionId } from '@shared/domain/ids'
import { isAtPrompt, isReplying, type PtySessionInfo } from '@shared/domain/pty'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'

/** What the claude on a session is doing; null when its state is not one of these (a prompt), or not known. */
export type TurnStatus = 'busy' | 'idle' | null

/** A terminal's status as its turn's: `shell` is a turn that ended with a background command still
 *  running, which `EndedTurn.backgroundTasks` then counts. */
export function turnStatusOf(status: PtySessionInfo['status']): TurnStatus {
  return isReplying(status) ? 'busy' : isAtPrompt(status) ? 'idle' : null
}

export interface EndedTurn { text: string; backgroundTasks: number; interrupted: boolean }

export interface TerminalTurnsDeps {
  /** The sessions to follow now: the watched ones with no live chat. */
  following: () => SessionId[]
  /** Each of these sessions' claude now, in a terminal here or in a program Apiary does not own; a session nothing runs is left out. */
  statuses: (ids: SessionId[]) => Promise<ReadonlyMap<SessionId, TurnStatus>>
  /** The turn that just ended, from the session's transcript. */
  endedTurn: (id: SessionId) => Promise<EndedTurn>
  ended: (id: SessionId, turn: EndedTurn) => void
  now: () => number
}

export const TURN_POLL_MS = 2000
/** How long a session must have read idle, at two looks or more, for its turn to be over: claude reads idle for a moment between a turn and the message queued behind it. */
const TURN_SETTLED_MS = 1500
/** Looks at which a session may be missing (a file being rewritten) before it counts as gone. */
const MISSING_LOOKS = 3

interface Seen {
  busy: boolean
  /** When it turned idle after being busy; null while it has not. */
  idleSince: number | null
  missing: number
}

/**
 * The turn ends of sessions that run outside a chat, which has no event for them: a look at each
 * one's status, and a turn is over once it went from busy to idle and stayed there. A turn already
 * over at the first look is not reported, and a session a chat takes over is let go, since the
 * chat says when its own turns end.
 */
export class TerminalTurns {
  private readonly seen = new Map<SessionId, Seen>()
  private looking = false

  constructor(private readonly deps: TerminalTurnsDeps) {}

  /** Whether the session's claude is mid-turn, as last seen; null for one nothing is known of. */
  busy(id: SessionId): boolean | null { return this.seen.get(id)?.busy ?? null }

  async look(): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      const ids = this.deps.following()
      for (const id of this.seen.keys()) if (!ids.includes(id)) this.seen.delete(id)
      if (ids.length === 0) return
      const statuses = await this.deps.statuses(ids)
      const over = ids.filter((id) => this.isOver(id, statuses.get(id)))
      await Promise.all(over.map((id) => this.report(id)))
    } catch (e) {
      log.warn('driving', 'could not look at the watched terminals', { error: errorMessage(e).slice(0, 120) })
    } finally {
      this.looking = false
    }
  }

  /** Takes one status in; true when it completes a turn's end. */
  private isOver(id: SessionId, status: TurnStatus | undefined): boolean {
    const seen = this.seen.get(id)
    if (status === undefined) {
      if (seen !== undefined && ++seen.missing >= MISSING_LOOKS) this.seen.delete(id)
      return false
    }
    if (seen === undefined) { this.seen.set(id, { busy: status === 'busy', idleSince: null, missing: 0 }); return false }
    seen.missing = 0
    if (status !== 'idle') {
      // A prompt inside a turn is still that turn.
      if (status === 'busy') seen.busy = true
      seen.idleSince = null
      return false
    }
    if (!seen.busy) return false
    seen.idleSince ??= this.deps.now()
    if (this.deps.now() - seen.idleSince < TURN_SETTLED_MS) return false
    seen.busy = false
    seen.idleSince = null
    return true
  }

  private async report(id: SessionId): Promise<void> {
    const turn = await this.deps.endedTurn(id)
    // A chat may have taken the session over, or the watch ended, while the transcript was read.
    if (this.deps.following().includes(id)) this.deps.ended(id, turn)
  }
}
