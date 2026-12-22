import { randomUUID } from 'node:crypto'
import type { ResidentMessage, ResidentTurnOrigin } from '@shared/domain/residents'
import type { QuietTrigger } from './residentMessages'

/** A resident's running turn: the answer as it grows, and what started it. */
export interface Turn {
  message: ResidentMessage
  /** Text came as stream deltas, so the whole `assistant` message repeats it. */
  streamed: boolean
  /** Set for a turn claude started with nothing sent (a background task ended): the space's attention write count when it opened. */
  ownStartAttentionWrites: number | null
  /** What started it; a message that joins the turn does not change it. */
  origin: ResidentTurnOrigin
  /** The note that opened this turn, when one did: hidden with the answer if the turn found nothing to do. */
  trigger: QuietTrigger | null
  /** Its latest message is Claude Code refusing its login (`isLoginRefusal`). */
  loginRefused: boolean
}

export function newTurn(ownStartAttentionWrites: number | null, origin: ResidentTurnOrigin, trigger: Turn['trigger'] = null): Turn {
  return { message: { id: randomUUID(), role: 'assistant', text: '', at: Date.now(), streaming: true }, streamed: false, ownStartAttentionWrites, origin, trigger, loginRefused: false }
}
