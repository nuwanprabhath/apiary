import type { ResidentTurnOrigin } from '@shared/domain/residents'

/** How much the turn guard holds back for each origin: a proactive wake most, then Apiary's own lines, then a person's. */
const RESTRICTION: Record<ResidentTurnOrigin, number> = { proactive: 2, note: 1, cycle: 1, own: 1, slack: 0, user: 0 }

/** The origin the guard holds closer of the two; `a` on a tie. */
export function stricter(a: ResidentTurnOrigin, b: ResidentTurnOrigin): ResidentTurnOrigin {
  return RESTRICTION[b] > RESTRICTION[a] ? b : a
}

interface Written { origin: ResidentTurnOrigin; text: string; replayed: boolean }

/**
 * The lines written to a resident's claude that it has not answered yet, oldest first, and the origin
 * the turn guard holds. A line is answered by the first `result` after claude replayed it (it was taken
 * in, `--replay-user-messages`); a `result` with no replay since the last one answers nothing, so a
 * turn claude opens itself neither adds nor removes a line. Every turn is held at least as closely as
 * the strictest line still unanswered, a person's included. Lines are matched to replays by the text
 * written, oldest first; a replay drops the earlier lines claude never took in.
 */
export class TurnOrigins {
  private unanswered: Written[] = []
  private latest: ResidentTurnOrigin | null = null

  /** What started the latest turn a message opened, as the guard holds it; null before any. */
  get last(): ResidentTurnOrigin | null { return this.latest }

  /** A line `text` asked for with `asked` is about to be written; the origin its turn must carry. */
  written(asked: ResidentTurnOrigin, text: string): ResidentTurnOrigin {
    this.unanswered.push({ origin: asked, text: text.trim(), replayed: false })
    return this.unanswered.reduce((o, w) => stricter(o, w.origin), asked)
  }

  /** The line was never written (claude could not start). */
  unwritten(text: string): void {
    const at = this.unanswered.map((w) => w.text).lastIndexOf(text.trim())
    if (at >= 0) this.unanswered.splice(at, 1)
  }

  /**
   * Claude took in a line with this text: the oldest written one not yet taken in. Claude takes input
   * in order, so every line written before it and not taken in was dropped (an interrupt clears
   * claude's queue) and is answered now. A text never written changes nothing.
   */
  replayed(text: string): void {
    const taken = text.trim()
    const at = this.unanswered.findIndex((x) => !x.replayed && x.text === taken)
    if (at < 0) return
    const w = this.unanswered[at]
    if (w !== undefined) w.replayed = true
    this.unanswered = this.unanswered.filter((x, i) => i >= at || x.replayed)
  }

  /** A turn opened (or was closed further) with `origin`. */
  opened(origin: ResidentTurnOrigin): void { this.latest = origin }

  /** A `result`: every line taken in since the last one is answered. */
  answered(): void { this.unanswered = this.unanswered.filter((w) => !w.replayed) }

  /** The process went with nothing waiting to be written to the next one: no line is left to answer. */
  lost(): void { this.unanswered = [] }
}
