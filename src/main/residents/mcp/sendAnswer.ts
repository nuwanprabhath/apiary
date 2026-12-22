import type { OpenElsewhere, SendResult } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { DriveControl } from './deskControl'
import { fail, ok, type ToolResult } from './toolKit'

const DOING = { idle: 'idle there', busy: 'busy there', waiting: 'waiting on a prompt there' }

/** That a message was not sent because the session is open in a program Apiary does not own. */
export const notSentElsewhere = (title: string, { where, status }: OpenElsewhere): string =>
  `Not sent: ${title} is open in ${where}${status === null ? '' : ` (${DOING[status]})`}, and a second Claude on it would lose messages.`

/** What `send_to_session` tells Regent happened to its message. `watched`: Apiary reports the session's turn ends to it; `resumed`: what sending brought back, when the session was closed (`resumedNote`). */
function sendAnswer(how: SendResult, title: string, watched: boolean, resumed: string | undefined): string {
  if (how === 'queued') return `Queued: ${title} is busy; it will take your message after the current turn.`
  if (how === 'sent') return resumed === undefined ? `Sent to ${title}.` : `Resumed ${title}${resumed} and sent.`
  const hears = watched ? 'You will hear when its turn ends.' : 'Call watch_session to hear when its turn ends.'
  if (how === 'typed') return `Typed into ${title}'s terminal; it is mid-turn, so Claude takes the message in when that turn ends. ${hears}`
  if ('blocked' in how) return `Queued behind a waiting prompt: ${how.blocked}. Answer it with answer_prompt first.`
  return `${notSentElsewhere(title, how.elsewhere)} Wait until it is closed there and send again, ask the owner to pass it on, `
    + `or send with fork: true to work in a copy of the session. ${hears}`
}

/** What `send_to_session` does: sends to the session, or to a new fork of it. `resumed` is asked before sending: afterwards every session is running. */
export async function sendToSession(
  drive: DriveControl, session: { id: SessionId; title: string }, a: { text: string; taskId: string | null; fork: boolean }, resumed: () => Promise<string | undefined>,
): Promise<ToolResult> {
  if (!a.fork) {
    const note = await resumed()
    const how = await drive.send(session.id, a.text, a.taskId)
    const said = sendAnswer(how, session.title, drive.isWatched(session.id), note)
    return typeof how === 'object' && 'elsewhere' in how ? fail(said) : ok(said)
  }
  const fork = await drive.sendToFork(session.id, a.text, a.taskId)
  return ok(`Sent to a new fork of ${session.title} (id: ${fork}). The original is unchanged; use the new id from now on.`)
}
