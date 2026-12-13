import type { ResidentTurnOrigin } from '@shared/domain/residents'

/** How much the turn guard holds back for each origin: a proactive wake most, then Apiary's own lines, then a person's. */
const RESTRICTION: Record<ResidentTurnOrigin, number> = { proactive: 2, note: 1, cycle: 1, own: 1, slack: 0, user: 0 }

/** The origin the guard holds closer of the two; `a` on a tie. */
export function stricter(a: ResidentTurnOrigin, b: ResidentTurnOrigin): ResidentTurnOrigin {
  return RESTRICTION[b] > RESTRICTION[a] ? b : a
}

/**
 * The origins of the lines written to a resident's claude that no `result` has answered yet, oldest
 * first, and the origin the turn guard holds. Claude may answer a line that arrived mid-turn in that
 * turn or in one of its own after the `result`, so a line counts as unanswered until a `result` of its
 * own could have answered it: until then every turn is held at least as closely as that line's origin,
 * a person's line included. Each `result` answers at least the oldest line, except one of a turn claude
 * opened itself (a background task ended), which answers none; when claude folded several lines into
 * one turn, or a line joined a turn of its own, the rest stay counted until later results, which holds
 * a turn too many, never one too few.
 */
export class TurnOrigins {
  private unanswered: ResidentTurnOrigin[] = []
  private latest: ResidentTurnOrigin | null = null

  /** What started the latest turn a message opened, as the guard holds it; null before any. */
  get last(): ResidentTurnOrigin | null { return this.latest }

  /** A line asked for with `asked` is about to be written; the origin its turn must carry. */
  written(asked: ResidentTurnOrigin): ResidentTurnOrigin {
    this.unanswered.push(asked)
    return this.unanswered.reduce(stricter, asked)
  }

  /** The line was never written (claude could not start). */
  unwritten(asked: ResidentTurnOrigin): void {
    const at = this.unanswered.lastIndexOf(asked)
    if (at >= 0) this.unanswered.splice(at, 1)
  }

  /** A turn opened (or was closed further) with `origin`. */
  opened(origin: ResidentTurnOrigin): void { this.latest = origin }

  /** A `result`: the oldest line is answered. */
  answered(): void { this.unanswered.shift() }

  /** The process went with nothing waiting to be written to the next one: no line is left to answer. */
  lost(): void { this.unanswered = [] }
}
