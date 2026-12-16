import type { DriveControl } from './deskControl'
import { intIn, text } from './toolKit'

export interface AnswerArgs { sessionId: string; offerId: string | null; choice?: number; text?: string; requestId?: string; allow?: boolean }

export const ANSWER_PROMPT_DESCRIPTION = 'Answer the prompt a driven session is blocked on (a "[Session prompt]" note). A terminal: `choice` (1-9) types that menu option, or `text` types the text and Enter; refused when no prompt is on its screen now. A chat: `requestId` and `allow`. Answer only when the choice is clearly within the task you gave the session; otherwise ask the owner first and pass their decision on.'

export const ANSWER_PROMPT_PROPERTIES = {
  choice: { type: 'integer', minimum: 1, maximum: 9 }, text: { type: 'string' },
  requestId: { type: 'string' }, allow: { type: 'boolean' },
}

/** The tool's arguments, or the sentence saying what is wrong: a chat gives `requestId` with `allow`, a terminal exactly one of `choice` and `text`. */
export function parseAnswerPrompt(a: Record<string, unknown>, sessionId: string, offerId: string | null): AnswerArgs | string {
  const choice = a.choice === undefined ? undefined : intIn(a.choice, 1, 9)
  const body = a.text === undefined ? undefined : text(a.text, 2000)
  if (choice === null) return 'choice is a number from 1 to 9.'
  if (body === null) return 'text is 1 to 2000 characters.'
  const { requestId, allow } = a
  if (requestId !== undefined && (typeof requestId !== 'string' || requestId === '' || requestId.length > 200)) return "requestId is the permission request's id."
  if (allow !== undefined && typeof allow !== 'boolean') return 'allow is true or false.'
  const wrong = requestId !== undefined ? allow === undefined || choice !== undefined || body !== undefined : (choice === undefined) === (body === undefined)
  if (wrong) return 'Give requestId with allow (a chat), or exactly one of choice and text (a terminal).'
  return {
    sessionId, offerId,
    ...(choice !== undefined ? { choice } : {}), ...(body !== undefined ? { text: body } : {}),
    ...(typeof requestId === 'string' ? { requestId } : {}), ...(typeof allow === 'boolean' ? { allow } : {}),
  }
}

/** What the gate sees of an answer: a message to the session. */
export const answerAsMessage = (a: AnswerArgs): string => a.text ?? `<answer ${String(a.choice ?? a.requestId ?? '')}>`

export const driveAnswer = (d: DriveControl, id: Parameters<DriveControl['answerPrompt']>[0], a: AnswerArgs): Promise<string> =>
  d.answerPrompt(id, {
    ...(a.choice !== undefined ? { choice: a.choice } : {}), ...(a.text !== undefined ? { text: a.text } : {}),
    ...(a.requestId !== undefined ? { requestId: a.requestId } : {}), ...(a.allow !== undefined ? { allow: a.allow } : {}),
  })
