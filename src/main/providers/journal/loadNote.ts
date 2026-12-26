/** What a chat says about the conversation it has just loaded, if anything. */
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { OUTSIDE_CONVERSATION_TEXT } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import type { EngineStates, Reconciled } from './types'

/** Whether Apiary has run the conversation: every chat it runs stores a mode. Asked before a chat stores one. */
export const hasRunHere = (engine: EngineStates, id: SessionId): boolean =>
  (engine.of(id)?.permissionMode ?? null) !== null || engine.ranInTerminal(id)

/** `hadText` is whether Apiary held any before the load; `ranHere` is whether Apiary has ever run it. */
export function loadNote(id: ProviderId, outcome: Reconciled, hadText: boolean, ranHere: boolean): string | null {
  if (outcome === 'kept') return `${PROVIDERS[id].text.command} has no record of the last messages of this conversation.`
  // Text Apiary holds without ever having run the conversation was read from somewhere else.
  return !ranHere && hadText ? OUTSIDE_CONVERSATION_TEXT : null
}
