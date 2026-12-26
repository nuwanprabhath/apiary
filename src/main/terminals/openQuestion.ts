import type { PtySnapshot } from '@shared/domain/pty'
import { PROVIDERS } from '@shared/providers'
import { within } from '@shared/within'
import type { PtyManager } from '../pty/ptyManager'
import { renderScreen } from '../pty/screen'

/** A stuck screen worker must not hold a message for good. */
const SCREEN_WAIT_MS = 2000

/** `sendPrompt` stopped before Enter, because Enter could have answered a question on the screen. */
export class PromptRefusedError extends Error {
  /** `typed`: the text was already pasted, so sending it again could send it twice. */
  constructor(message: string, readonly typed: boolean) {
    super(message)
    this.name = 'PromptRefusedError'
  }
}

type ScreenSource = Pick<PtyManager, 'snapshot' | 'providerOf' | 'outputCount'>

/**
 * Throws when a question is open on the pty's screen, or when that cannot be told. The answer is the
 * screen profile's, the one the tab's dot shows; `typed` says that the text is already in the terminal.
 *
 * The screen comes from a snapshot, which waits for every byte received so far: the copy
 * `PtyManager.screen` answers from can be 100 ms old, long enough for a box to open unseen.
 */
export async function refuseOverQuestion(pty: ScreenSource, ptyId: string, typed: boolean): Promise<void> {
  const provider = pty.providerOf(ptyId)
  const snap = await freshSnapshot(pty, ptyId)
  if (snap === null) {
    // Nothing was ever drawn, so no box is.
    if (pty.outputCount(ptyId) === 0) return
    throw new PromptRefusedError(
      `Apiary cannot read this terminal, so it did not send the message: a question could be open.${typed ? LEFT_BEHIND : ''}`, typed)
  }
  const screen = await renderScreen(snap.data, snap.cols, snap.rows)
  const profile = PROVIDERS[provider ?? 'claude'].screen
  const who = provider === null ? 'The program in this terminal' : PROVIDERS[provider].text.label
  if (profile.explain(screen, 0, 0, true).status !== 'waiting') {
    if (profile.takesMessage?.(screen) !== false) return
    throw new PromptRefusedError(typed
      ? `Apiary can no longer see where ${who} takes a message, so it did not send it: a question could be open.${LEFT_BEHIND}`
      : `Apiary cannot see where ${who} takes a message in this terminal, so it did not send it: a question could be open. Look at the terminal, then send the message again.`, typed)
  }
  throw new PromptRefusedError(typed
    ? `${who} asked a question while the message was being typed, so Apiary did not send it.${LEFT_BEHIND}`
    : `${who} is waiting for an answer in the terminal, so the message was not sent. Answer it there, then send the message again.`, typed)
}

const LEFT_BEHIND = ' Its text may still be in the terminal’s message box.'

async function freshSnapshot(pty: ScreenSource, ptyId: string): Promise<PtySnapshot | null> {
  let snap: PtySnapshot | null = null
  await within(pty.snapshot(ptyId).then((s) => { snap = s }), SCREEN_WAIT_MS)
  return snap
}
