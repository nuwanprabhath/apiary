import type { SessionId } from './ids'

/**
 * What became of a message Regent sent into a session: `sent` (its claude has not taken it in yet),
 * `received`, `answered` (the turn that took it in ended), `notReceived` (its claude ended, or Apiary
 * restarted, first) or `refused` (nothing was sent).
 */
export const REGENT_MESSAGE_STATES = ['sent', 'received', 'answered', 'notReceived', 'refused'] as const
export type RegentMessageState = (typeof REGENT_MESSAGE_STATES)[number]

/** One message as Regent's Activity tab shows it. */
export interface RegentMessage {
  id: string
  sessionId: SessionId
  /** The session's title now; null when Apiary no longer has the session. */
  title: string | null
  /** Epoch ms. */
  at: number
  /** The first line of the message. */
  line: string
  state: RegentMessageState
  /** Why nothing was sent ("open in VS Code"), for `refused`; null otherwise. */
  why: string | null
}
