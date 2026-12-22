import type { Reach, Routine } from '@shared/domain/proactive'
import { oneLine } from '@shared/text'

const ABOUT_MAX = 500
const WAKE_EDIT_MAX = 2000
const ID_MAX = 64

/** What the diagnostic log says of a wake. Its text and its label hold what the person or Regent wrote, which that log never gets. */
export interface WakeLogged { kind: 'signals' | 'routine' | 'checkBack' | 'review' | 'offerEdit'; /** Its ids, or the kinds of its signals. */ of: readonly string[] }

/** The highest reach: slack, then inApp, then none. */
export function highestReach(reaches: readonly Reach[]): Reach {
  if (reaches.includes('slack')) return 'slack'
  return reaches.includes('inApp') ? 'inApp' : 'none'
}

/** The snapshot already lists each signal, fenced where it is untrusted. */
export const signalsWake = (reach: Reach, snapshot: string): string => `[Proactive signals ${reach}]\n${snapshot}`
export const routineWake = (r: Routine, snapshot: string): string => `[Routine ${oneLine(r.name, ID_MAX)}]\n${r.instructions}\n\n${snapshot}`
export const reviewWake = (snapshot: string): string => `[Situation review]\n${snapshot}`
/** `about` and the id stay on the prefix line: a line break in them cannot start a forged prefix or snapshot line. */
const checkBackWake = (id: string, about: string, snapshot: string): string => `[Check-back ${oneLine(id, ID_MAX)}] ${oneLine(about, ABOUT_MAX)}\n${snapshot}`
/** One or several check-backs due together: a prefix line each, then the snapshot once. */
export function checkBacksWake(due: readonly { id: string; about: string }[], snapshot: string): string {
  const first = due[0]
  if (due.length === 1 && first !== undefined) return checkBackWake(first.id, first.about, snapshot)
  const lines = due.map((c) => `[Check-back ${oneLine(c.id, ID_MAX)}] ${oneLine(c.about, ABOUT_MAX)}`)
  return `${lines.join('\n')}\n${snapshot}`
}
export const editWake = (offerId: string, text: string): string => `[Offer answer ${oneLine(offerId, ID_MAX)}] edit: ${oneLine(text, WAKE_EDIT_MAX)}`
