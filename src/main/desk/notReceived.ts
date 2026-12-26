import { fenceBlock, fenceLine, titleShown } from '@shared/text'
import { agentTime } from '@shared/time'
import type { SentMessage } from './regentRecordStore'

/** How much of each message is kept, and quoted back to Regent. */
export const MESSAGE_KEPT = 200
/** How much of a session's title a note to Regent shows. */
export const TITLE_SHOWN = 80
/** How many messages one note quotes; the rest are counted. */
const NOTE_MAX = 20

const AGAIN = 'Apiary does not send it again: check the session first, and send again only if it is still needed.'
const them = (lost: readonly SentMessage[]): string => (lost.length === 1 ? 'this message' : 'these messages')
const quotedMessages = (lost: readonly SentMessage[], head: (m: SentMessage) => string): string[] =>
  [...lost.slice(-NOTE_MAX).map((m) => `${head(m)}\n${fenceBlock(m.text, MESSAGE_KEPT)}`), ...(lost.length > NOTE_MAX ? [`and ${String(lost.length - NOTE_MAX)} older.`] : [])]

export const notReceivedLabel = (lost: readonly SentMessage[]): string =>
  lost.length === 1 ? 'A message was not received' : `${String(lost.length)} messages were not received`

/** The note naming the messages whose agent ended, or that Apiary's restart caught, before they were taken in. */
export function notReceivedNote(lost: readonly SentMessage[], titleOf: (sessionId: string) => string | null): string {
  return [
    `[Messages not received] ${lost.length === 1 ? 'A session' : 'Sessions'} never took in ${them(lost)} of yours: the agent ended, or Apiary restarted, first.`,
    ...quotedMessages(lost, (m) => `- Session ${m.sessionId} ${fenceLine(titleShown(titleOf(m.sessionId) ?? 'no longer in Apiary'), TITLE_SHOWN)}, sent ${agentTime(m.at)}:`),
    AGAIN,
  ].join('\n')
}

/** What a "chat stopped" event adds when the chat stopped before taking these in; '' for none. */
export function notReceivedTail(lost: readonly SentMessage[]): string {
  if (lost.length === 0) return ''
  return `\n${[`It stopped before it took in ${them(lost)} of yours:`, ...quotedMessages(lost, (m) => `- Sent ${agentTime(m.at)}:`), AGAIN].join('\n')}`
}
