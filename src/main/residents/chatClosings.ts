import { errorMessage } from '@shared/errors'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'

/** A start that waited for a stop which turned the resident off: nothing is started. */
class StartDropped extends Error {
  constructor() { super('stopped') }
}

/** Whether a start was refused because the chat was turned off, cleared or closed, rather than failing. */
export const isStartDropped = (e: unknown): boolean => e instanceof StartDropped

/** What a message's turn ends with when claude could not be started for it. */
export function startFailureNote(name: string, e: unknown): string {
  return e instanceof StartDropped ? `${name} was stopped before it could answer.` : `${name} could not be started: ${errorMessage(e)}`
}

/** What a finished turn says: its text, with `note` (an error) after it, or alone when there is no text. */
export function turnEndText(text: string, note: string | null): string {
  return note !== null && text !== '' ? `${text}\n\n${note}` : text || (note ?? '')
}

/**
 * The order of a resident chat's stops and starts. A message sent while a stop or clear runs waits
 * for all of it, not only the old process's exit, then starts claude again, unless that stop was
 * final (the resident turned off, or the chat cleared) or the chat was closed for good.
 */
export class ChatClosings {
  private current: Promise<void> | null = null
  /** Moved as a final stop finishes: a start that waited across it is dropped. */
  private epoch = 0
  private closedForGood = false
  /** When the last final stop was asked for and the chat last turned back on, in call order. */
  private seq = 0
  private lastFinal = 0
  private lastReopen = 0

  /** Runs a stop or clear as the one under way. */
  run(work: () => Promise<void>, final: boolean): Promise<void> {
    if (final) this.lastFinal = ++this.seq
    const run: Promise<void> = (async () => {
      await work()
      if (final) this.epoch += 1
    })().finally(() => { if (this.current === run) this.current = null })
    this.current = run
    return run
  }

  /** The resident turned back on: a start waiting across the stop that turned it off runs after all. */
  reopen(): void { this.lastReopen = ++this.seq }

  /** Quit, or the resident removed: no start ever runs again. */
  closeForGood(): void { this.closedForGood = true }
  get closed(): boolean { return this.closedForGood }

  /**
   * Waits out the stop under way (or, with none recorded, the old process's `exited`), then throws
   * `StartDropped` when that turned the chat off. What it waits for is read when it is called.
   */
  async beforeStart(exited: Promise<unknown> | null): Promise<void> {
    if (this.closedForGood) throw new StartDropped()
    const epoch = this.epoch
    const current = this.current
    if (current !== null) await ignoreErrorsAsync(() => current, 'the stop reports its own failure')
    else if (exited !== null) await exited
    if (this.closedForGood || (this.epoch !== epoch && this.lastReopen < this.lastFinal)) throw new StartDropped()
  }
}
