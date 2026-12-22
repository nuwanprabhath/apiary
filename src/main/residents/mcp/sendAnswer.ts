import type { SendResult } from '@shared/domain/chat'

/** What `send_to_session` tells Regent happened to its message. */
export function sendAnswer(how: SendResult, title: string, resumed?: string): string {
  if (typeof how === 'object') return `Queued behind a waiting prompt: ${how.blocked}. Answer it with answer_prompt first.`
  if (how === 'queued') return `Queued: ${title} is busy; it will take your message after the current turn.`
  if (how === 'sent') return resumed === undefined ? `Sent to ${title}.` : `Resumed ${title}${resumed} and sent.`
  return `Typed into ${title}'s terminal; it is mid-turn, so Claude takes the message in when that turn ends. Apiary does not watch a terminal's turns.`
}
