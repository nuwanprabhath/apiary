/** Sending the note to the new chat, and hearing whether it was taken. */
import type { ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'

/** How long the note is watched for a refusal; after that it counts as taken. */
export const NOTE_WAIT_MS = 10_000

export interface NoteChannel {
  send: (sessionId: SessionId, text: string) => void
  onState: (listener: (state: ChatState) => void) => () => void
}

const REFUSED_ENDINGS: Partial<Record<NonNullable<ChatState['ended']>['reason'], string>> = {
  quota: 'The usage limit is reached',
  refused: 'The message was refused',
  failed: 'The message could not be answered',
}

function refusalOf(state: ChatState): string | null {
  if (state.error !== null) return state.error
  if (state.status === 'exited') return 'The chat ended'
  const said = state.ended === null ? undefined : REFUSED_ENDINGS[state.ended.reason]
  return said === undefined ? null : state.ended?.error ?? said
}

/** Sends `text` and resolves with why it was refused, or null once it is taken. */
export function noteDelivery(channel: NoteChannel, sessionId: SessionId, text: string): Promise<string | null> {
  return new Promise((resolve) => {
    let busy = false
    let off = (): void => {}
    const finish = (refusal: string | null): void => {
      clearTimeout(timer)
      off()
      resolve(refusal)
    }
    const timer = setTimeout(() => { finish(null) }, NOTE_WAIT_MS)
    off = channel.onState((state) => {
      if (state.sessionId !== sessionId) return
      busy ||= state.status === 'busy'
      const refusal = refusalOf(state)
      if (refusal !== null) finish(refusal)
      else if ((state.streaming?.text ?? '') !== '' || (busy && state.status === 'idle')) finish(null)
    })
    try {
      channel.send(sessionId, text)
    } catch (e) {
      finish(errorMessage(e))
    }
  })
}
