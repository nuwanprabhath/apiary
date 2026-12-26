import type { SessionProvider } from '@shared/domain/ids'

/** Each combination seen. Invalidated by: nothing; a set is never changed. */
const known = new Map<string, ReadonlySet<SessionProvider>>()

/** The same set for the same agents, so a store selector can answer with one. */
export function providerSet(ids: Iterable<SessionProvider>): ReadonlySet<SessionProvider> {
  const set = new Set(ids)
  const key = [...set].sort().join()
  const same = known.get(key)
  if (same !== undefined) return same
  known.set(key, set)
  return set
}
