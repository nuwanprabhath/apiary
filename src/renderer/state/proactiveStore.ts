import type { Importance, Offer, ProactiveState } from '@shared/domain/proactive'
import { createIpcStore } from './createIpcStore'

/**
 * Proactive Regent's offers, goals, suggestions and activity, read from main and re-read on each
 * `proactiveChanged`. `null` until the first answer.
 */
const proactiveStore = createIpcStore<ProactiveState | null>({
  scope: 'residents',
  initial: null,
  fetch: () => window.apiary.proactiveState(),
  subscribe: (push) => window.apiary.onProactiveChanged(push),
})

export function useProactive(): ProactiveState | null {
  return proactiveStore.useStore()
}

const RANK: Record<Importance, number> = { minor: 0, important: 1, urgent: 2 }

/** The offers waiting for an answer, and the most important of them (null when none). */
export function openOfferCount(state: ProactiveState | null): { count: number; top: Importance | null } {
  const open = (state?.offers ?? []).filter((o: Offer) => o.state === 'offered')
  let top: Importance | null = null
  for (const o of open) if (top === null || RANK[o.importance] > RANK[top]) top = o.importance
  return { count: open.length, top }
}
