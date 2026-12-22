import { batchOrigin, batchText, NOTE_KEPT_MS, nextBatch, turnClass, type HeldLine } from './heldLines'
import type { KeptNotes } from './keptNotes'
import { TurnOrigins } from './turnOrigins'
import type { ResidentTurnOrigin } from '@shared/domain/residents'

/**
 * How long claude may show nothing of a message it was given, with no turn running, before the lines held
 * for it go anyway. It takes one in as it starts on it, so a longer silence means it never will.
 */
export const TAKE_IN_MS = 10_000

/** What the lines reach of their chat. */
export interface LinesHost {
  /** The kind has a turn guard: its turns are kept to one class. False writes every line at once. */
  guarded: boolean
  notes: KeptNotes
  /** The running turn's origin, or null when none runs. */
  turnOrigin: () => ResidentTurnOrigin | null
  /** Its claude is up and takes a line now. */
  up: () => boolean
  /** Quit, or the resident removed: no claude is ever started again. */
  closed: () => boolean
  /** Opens a turn with `batch`, or joins the running one, and writes it to claude as one message. */
  give: (batch: HeldLine[]) => void
}

/** How a process ended, for the lines it was given. */
export type Gone = 'stopped' | 'killed' | 'crashed'

/**
 * The lines on their way to a resident's claude. A guarded resident's turns are each of one class
 * (`turnClass`): a line joins the running turn only when it is of that turn's class and nothing waits;
 * any other is held here and goes when the turn has ended, a person's first. So a session's words in a
 * note never share a turn with the owner's own request, and that request keeps its shell.
 */
export class TurnLines {
  readonly origins = new TurnOrigins<HeldLine>()
  private waiting: HeldLine[] = []
  /** The running turn was asked to stop: claude would drop a line written now with the ones it queues. */
  private stopping = false
  private giveUp: NodeJS.Timeout | null = null

  constructor(private readonly host: LinesHost) {
    if (!host.guarded) return
    this.waiting = host.notes.list().map((n) => ({
      id: n.id, text: n.text, origin: 'note', doing: null, trigger: { id: n.id, label: n.label }, at: n.at,
      note: true, kept: true, late: true, parked: true, still: () => true, settle: () => {},
    }))
  }

  /** Something waits that needs no other start of claude: the resident is not idle. */
  get held(): boolean { return this.waiting.some((l) => !l.parked) }

  add(line: HeldLine): void {
    if (!this.host.guarded) { this.host.give([line]); return }
    if (line.kept) this.host.notes.add({ id: line.id, text: line.text, label: line.trigger?.label ?? '', at: line.at })
    const running = this.running()
    if (running !== null && this.waiting.length === 0 && !this.stopping && turnClass(running) === turnClass(line.origin)) {
      this.host.give([line])
      return
    }
    this.waiting.push(line)
    this.next()
  }

  /** Gives claude the next lines when nothing runs; called whenever a turn has ended or a claude has come up. */
  next(): void {
    if (this.host.turnOrigin() === null) this.stopping = false
    this.dropStale()
    if (this.waiting.length === 0) return
    if (this.running() !== null) {
      if (this.host.turnOrigin() === null) this.waitForTakeIn()
      return
    }
    const over = this.waiting.filter((l) => !l.still())
    this.waiting = this.waiting.filter((l) => !over.includes(l))
    this.drop(over)
    const batch = nextBatch(this.waiting, this.host.up())
    // At quit a person's line is answered that the resident stopped; a note stays in its file for the next start.
    if (batch === null || (this.host.closed() && !batch.every((l) => turnClass(l.origin) === 'person'))) return
    this.waiting = this.waiting.filter((l) => !batch.includes(l))
    this.host.give(batch)
  }

  /** The running turn's class is what a new line has to match; between turns, that of what claude was given and has not answered. */
  private running(): ResidentTurnOrigin | null { return this.host.turnOrigin() ?? this.origins.open }

  /** Records `batch` as written, or about to be when no claude is up; the origin its turn must carry and the text to write. */
  written(batch: HeldLine[]): { origin: ResidentTurnOrigin; text: string } {
    const text = batchText(batch)
    const origin = this.origins.written(batchOrigin(batch), text, { lines: batch, starting: true, opened: this.host.turnOrigin() === null })
    return { origin, text }
  }

  /** claude has been written `batch`. */
  given(batch: HeldLine[], text: string): void {
    this.origins.given(text)
    for (const l of batch) l.settle(true)
  }

  /**
   * No claude could be started for `batch`. `dropped` when the resident was turned off or cleared, which
   * takes everything held with it, as the chat's one answer says; otherwise its notes wait for the next start.
   */
  notGiven(batch: HeldLine[], text: string, dropped: boolean): void {
    this.origins.unwritten(text)
    if (dropped) { this.drop([...batch, ...this.waiting.splice(0)]); return }
    this.waiting = [...this.parkNotes(batch), ...this.waiting]
    for (const l of batch) l.settle(false)
  }

  /** claude took in a message with this text; whether it was one of ours. */
  replayed(text: string): boolean {
    const taken = this.origins.replayed(text)
    if (taken !== null) this.forget(taken)
    return taken !== null
  }

  /**
   * The turn is asked to stop. The returned function is called once claude has answered and its `result` had time
   * to come: what it was given before and has not taken in by then it dropped from its queue, so that is held
   * again. Not the message that opened the turn: that is what was stopped.
   */
  interrupting(): () => void {
    if (!this.host.guarded) return () => {}
    this.stopping = true
    const asked = this.origins.untaken()
    return () => {
      const dropped = this.origins.dropped(asked)
      this.forget(dropped.filter((w) => w.opened).flatMap((w) => w.lines))
      this.waiting = [...dropped.filter((w) => !w.opened).flatMap((w) => w.lines), ...this.waiting]
      this.next()
    }
  }

  /**
   * The process went. A stop of ours hands what it had not taken in to the next claude. After a death only the notes
   * are kept, for the next start: whatever was asked of it ended with the turn, which says why. A killed one is
   * started again by `ResidentRecovery` after a moment, so nothing held here starts it sooner.
   */
  gone(how: Gone): void {
    this.stopping = false
    const untaken = this.origins.lost().flatMap((w) => w.lines)
    if (!this.host.guarded) return
    const back = how === 'stopped' ? untaken.map((l) => ({ ...l, late: true })) : this.parkNotes(untaken)
    this.waiting = [...back, ...(how === 'killed' ? this.waiting.map((l) => ({ ...l, parked: true })) : this.waiting)]
  }

  /** The conversation is forgotten, and with it everything held. */
  clear(): void {
    this.origins.lost()
    this.drop(this.waiting.splice(0))
    this.host.notes.clear()
  }

  private parkNotes(lines: readonly HeldLine[]): HeldLine[] {
    return lines.filter((l) => l.note && l.origin !== 'proactive').map((l) => ({ ...l, late: true, parked: true }))
  }

  private drop(lines: readonly HeldLine[]): void {
    if (!this.host.closed()) this.forget(lines)
    for (const l of lines) l.settle(false)
  }

  private forget(lines: readonly HeldLine[]): void {
    const ids = lines.filter((l) => l.kept).map((l) => l.id)
    if (ids.length > 0) this.host.notes.remove(ids)
  }

  /** News that waited too long for a claude to come up is dropped. */
  private dropStale(): void {
    const cutoff = Date.now() - NOTE_KEPT_MS
    const stale = this.waiting.filter((l) => l.parked && l.at < cutoff)
    if (stale.length === 0) return
    this.waiting = this.waiting.filter((l) => !stale.includes(l))
    this.drop(stale)
  }

  private waitForTakeIn(): void {
    if (this.giveUp !== null) return
    this.giveUp = setTimeout(() => {
      this.giveUp = null
      if (this.host.turnOrigin() === null) this.origins.giveUpWaiting()
      this.next()
    }, TAKE_IN_MS)
    this.giveUp.unref()
  }
}
