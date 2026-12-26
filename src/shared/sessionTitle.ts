import { UNTITLED_SESSION } from './domain/session'
import { clip, flattenText, titleShown } from './text'

/** The longest name a person can give a session, a shell or a folder group; a longer one kept from before shows cut to this. */
export const SESSION_NAME_MAX = 200

/**
 * What a session is called wherever it is named: its own name, else the first line of its first
 * prompt, else `untitled`. Always one bounded line: a first prompt is a whole message, and one that
 * ran to thousands of characters filled every popup that named its session.
 */
export function sessionTitle(session: { title: string | null; firstPrompt: string | null }, untitled: string = UNTITLED_SESSION): string {
  const name = flattenText(session.title ?? '')
  if (name !== '') return clip(name, SESSION_NAME_MAX)
  const asked = flattenText(titleShown(session.firstPrompt ?? ''))
  return asked === '' ? untitled : asked
}
