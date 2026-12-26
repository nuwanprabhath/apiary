import type { DriveControl } from './deskControl'
import { intIn } from './toolKit'

export interface AnswerArgs { sessionId: string; offerId: string | null; choice?: number; requestId?: string; allow?: boolean }

export const ANSWER_PROMPT_DESCRIPTION = 'Answer the prompt a driven session is blocked on (a "[Session prompt]" note). A terminal: `choice` (1-9) types that menu option; refused when no prompt is on its screen now. Text is refused for a terminal: when no option fits, ask the owner to answer it there. A chat: `requestId` and `allow`. Answer only when the choice is clearly within the task you gave the session; otherwise ask the owner first and pass their decision on.'

export const ANSWER_PROMPT_PROPERTIES = {
  choice: { type: 'integer', minimum: 1, maximum: 9 },
  requestId: { type: 'string' }, allow: { type: 'boolean' },
}

/** The tool's arguments, or the sentence saying what is wrong: a chat gives `requestId` with `allow`, a terminal `choice`. */
export function parseAnswerPrompt(a: Record<string, unknown>, sessionId: string, offerId: string | null): AnswerArgs | string {
  const choice = a.choice === undefined ? undefined : intIn(a.choice, 1, 9)
  if (choice === null) return 'choice is a number from 1 to 9.'
  if (a.text !== undefined) return 'Text does not answer a prompt, and nothing was typed. Give choice (a terminal), or requestId with allow (a chat).'
  const { requestId, allow } = a
  if (requestId !== undefined && (typeof requestId !== 'string' || requestId === '' || requestId.length > 200)) return "requestId is the permission request's id."
  if (allow !== undefined && typeof allow !== 'boolean') return 'allow is true or false.'
  const wrong = requestId !== undefined ? allow === undefined || choice !== undefined : choice === undefined
  if (wrong) return 'Give requestId with allow (a chat), or choice (a terminal).'
  return {
    sessionId, offerId,
    ...(choice !== undefined ? { choice } : {}),
    ...(typeof requestId === 'string' ? { requestId } : {}), ...(typeof allow === 'boolean' ? { allow } : {}),
  }
}

/** What the gate sees of an answer: a message to the session. */
export const answerAsMessage = (a: AnswerArgs): string => `<answer ${String(a.choice ?? a.requestId ?? '')}>`

export const driveAnswer = (d: DriveControl, id: Parameters<DriveControl['answerPrompt']>[0], a: AnswerArgs): Promise<string> =>
  d.answerPrompt(id, {
    ...(a.choice !== undefined ? { choice: a.choice } : {}),
    ...(a.requestId !== undefined ? { requestId: a.requestId } : {}), ...(a.allow !== undefined ? { allow: a.allow } : {}),
  })
