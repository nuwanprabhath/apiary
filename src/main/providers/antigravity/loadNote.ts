/** What a chat says about the conversation it has just loaded, if anything. */
import { OUTSIDE_CONVERSATION_TEXT } from '@shared/domain/provider'
import type { Reconciled } from '../journal/types'

const LOST_TEXT = 'agy has no record of the last messages of this conversation.'

/** `hadText` is whether Apiary held any before the load; `ranHere` is whether Apiary has ever run it. */
export function loadNote(outcome: Reconciled, hadText: boolean, ranHere: boolean): string | null {
  if (outcome === 'kept') return LOST_TEXT
  // Text Apiary holds without ever having run the conversation was read from somewhere else.
  return !ranHere && hadText ? OUTSIDE_CONVERSATION_TEXT : null
}
