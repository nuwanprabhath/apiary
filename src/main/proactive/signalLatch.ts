import type { Signal } from '@shared/domain/proactive'

/** What was last passed on, by `kind|subject`, as the facts' JSON. Persisted so a restart does not send it all again. */
export type SeenSignals = Record<string, string>

const keyOf = (s: Signal): string => `${s.kind}|${JSON.stringify(s.subject)}`
const factsKey = (s: Signal): string => JSON.stringify(Object.entries(s.facts).sort(([a], [b]) => (a < b ? -1 : 1)))

/**
 * The signals of one run of a level-triggered program that are new or changed since the last run, and
 * what to remember. A signal absent from this run is forgotten, so a conflict that clears and returns fires again.
 */
export function latchSignals(seen: SeenSignals, signals: readonly Signal[]): { fresh: Signal[]; next: SeenSignals } {
  const next: SeenSignals = {}
  const fresh: Signal[] = []
  for (const s of signals) {
    const key = keyOf(s)
    const state = factsKey(s)
    next[key] = state
    if (seen[key] !== state) fresh.push(s)
  }
  return { fresh, next }
}
