import type { ResidentTurnOrigin } from '@shared/domain/residents'

/** How much the turn guard holds back for each origin: a proactive wake most, then Apiary's own lines, then a person's. */
const RESTRICTION: Record<ResidentTurnOrigin, number> = { proactive: 2, note: 1, cycle: 1, own: 1, slack: 0, user: 0 }

/** The origin the guard holds closer of the two; `a` on a tie. */
export function stricter(a: ResidentTurnOrigin, b: ResidentTurnOrigin): ResidentTurnOrigin {
  return RESTRICTION[b] > RESTRICTION[a] ? b : a
}

/** One message written to claude: it may carry several lines `L` of Apiary's (`TurnLines`). */
interface Written<L> {
  origin: ResidentTurnOrigin
  text: string
  replayed: boolean
  lines: readonly L[]
  /** It waits for a claude to be started, so none has been given it. */
  starting: boolean
  /** It opened the turn it was written for, rather than joining one. */
  opened: boolean
  /** claude took so long to take it in that nothing waits for it any more (`giveUpWaiting`). */
  overdue: boolean
}

/** A message claude was given and has not taken in. */
export type Untaken<L> = Pick<Written<L>, 'lines' | 'opened'>

/** How a message is written, when more than its text matters. */
interface WrittenAs<L> { lines?: readonly L[]; starting?: boolean; opened?: boolean }

/**
 * The messages written to a resident's claude that it has not answered yet, oldest first, and the origin
 * the turn guard holds. A message is answered by the first `result` after claude replayed it (it was taken
 * in, `--replay-user-messages`); a `result` with no replay since the last one answers nothing, so a
 * turn claude opens itself neither adds nor removes one. Every turn is held at least as closely as
 * the strictest message still unanswered, a person's included. Messages are matched to replays by the text
 * written, oldest first; a replay drops the earlier ones claude never took in. A local command
 * (`/context`) is never replayed: a `result` with nothing taken in answers it.
 */
export class TurnOrigins<L = never> {
  private unanswered: Written<L>[] = []
  private latest: ResidentTurnOrigin | null = null

  /** What started the latest turn a message opened, as the guard holds it; null before any. */
  get last(): ResidentTurnOrigin | null { return this.latest }

  /** The strictest origin of the messages claude may still answer, or null when none is left; one it never took in stops counting once overdue. */
  get open(): ResidentTurnOrigin | null {
    const left = this.unanswered.filter((w) => !w.overdue)
    return left.reduce<ResidentTurnOrigin | null>((o, w) => (o === null ? w.origin : stricter(o, w.origin)), null)
  }

  /** A message `text` asked for with `asked` is about to be written; the origin its turn must carry. */
  written(asked: ResidentTurnOrigin, text: string, as: WrittenAs<L> = {}): ResidentTurnOrigin {
    this.unanswered.push({
      origin: asked, text: text.trim(), replayed: false, lines: as.lines ?? [], starting: as.starting ?? false, opened: as.opened ?? false, overdue: false,
    })
    return this.unanswered.reduce((o, w) => stricter(o, w.origin), asked)
  }

  /** The message waiting for a claude has been written to one. */
  given(text: string): void {
    const w = this.unanswered.find((x) => x.starting && x.text === text.trim())
    if (w !== undefined) w.starting = false
  }

  /** The message was never written (claude could not start). */
  unwritten(text: string): void {
    const at = this.unanswered.map((w) => w.text).lastIndexOf(text.trim())
    if (at >= 0) this.unanswered.splice(at, 1)
  }

  /**
   * Claude took in a message with this text: the oldest written one not yet taken in. Claude takes input
   * in order, so every one written before it and not taken in was dropped (an interrupt clears
   * claude's queue) and is answered now. A text never written changes nothing and gives null; otherwise
   * the lines that need no more keeping, the dropped ones included.
   */
  replayed(text: string): L[] | null {
    const taken = text.trim()
    const at = this.unanswered.findIndex((x) => !x.replayed && x.text === taken)
    if (at < 0) return null
    const w = this.unanswered[at]
    if (w !== undefined) w.replayed = true
    const done = this.unanswered.slice(0, at + 1).flatMap((x) => x.lines)
    this.unanswered = this.unanswered.filter((x, i) => i >= at || x.replayed)
    return done
  }

  /** A turn opened (or was closed further) with `origin`. */
  opened(origin: ResidentTurnOrigin): void { this.latest = origin }

  /** A `result`: every message taken in since the last one is answered; with none taken in, a person's local command is. */
  answered(): void {
    if (!this.unanswered.some((w) => w.replayed)) {
      const command = this.unanswered.findIndex((w) => !w.starting && w.text.startsWith('/') && RESTRICTION[w.origin] === 0)
      if (command >= 0) this.unanswered.splice(command, 1)
    }
    this.unanswered = this.unanswered.filter((w) => !w.replayed)
  }

  /** The messages claude has been given and not taken in. */
  untaken(): readonly Untaken<L>[] { return this.unanswered.filter((w) => !w.replayed && !w.starting) }

  /** claude dropped those of `asked` it has still not taken in; which they were. */
  dropped(asked: readonly Untaken<L>[]): Untaken<L>[] {
    const gone = this.unanswered.filter((w) => !w.replayed && asked.includes(w))
    this.unanswered = this.unanswered.filter((w) => !gone.includes(w))
    return gone
  }

  /** claude shows no sign of taking in what it was given: nothing waits for it, though a turn is still held at its origin. */
  giveUpWaiting(): void { for (const w of this.unanswered) if (!w.replayed && !w.starting) w.overdue = true }

  /** The process went: only a message waiting for the next one is left to answer. Those it never took in. */
  lost(): Untaken<L>[] {
    const gone = this.unanswered.filter((w) => !w.starting)
    this.unanswered = this.unanswered.filter((w) => w.starting)
    return gone.filter((w) => !w.replayed)
  }
}
