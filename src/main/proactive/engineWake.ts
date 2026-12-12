import type { Reach, Routine } from '@shared/domain/proactive'

/** The highest reach: slack, then inApp, then none. */
export function highestReach(reaches: readonly Reach[]): Reach {
  if (reaches.includes('slack')) return 'slack'
  return reaches.includes('inApp') ? 'inApp' : 'none'
}

/** The snapshot already lists each signal, fenced where it is untrusted. */
export const signalsWake = (reach: Reach, snapshot: string): string => `[Proactive signals ${reach}]\n${snapshot}`
export const routineWake = (r: Routine, snapshot: string): string => `[Routine ${r.name}]\n${r.instructions}\n\n${snapshot}`
export const reviewWake = (snapshot: string): string => `[Situation review]\n${snapshot}`
export const checkBackWake = (id: string, about: string, snapshot: string): string => `[Check-back ${id}] ${about}\n${snapshot}`
export const editWake = (offerId: string, text: string): string => `[Offer answer ${offerId}] edit: ${text}`
