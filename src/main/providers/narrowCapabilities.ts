import type { ProviderCapabilities } from '@shared/domain/provider'
import { isRecord } from '@shared/guards'

/** Every word a capability can be, the least able first. */
const LEAST_FIRST: readonly unknown[] = [
  'none', 'never', 'while-open', 'always', 'enforced',
] satisfies (ProviderCapabilities['policy'] | ProviderCapabilities['sessions']['schedule'])[]

/** Efforts are the same by id: a program may word one another way. */
const sameEntry = (a: unknown, b: unknown): boolean => (isRecord(a) && isRecord(b) ? a.id === b.id : a === b)

function least(declared: unknown, reported: unknown): unknown {
  if (declared === null || reported === null) return null
  if (Array.isArray(declared)) return declared.filter((x) => Array.isArray(reported) && reported.some((y) => sameEntry(x, y)))
  if (isRecord(declared)) return Object.fromEntries(Object.entries(declared).map(([key, value]) => [key, least(value, isRecord(reported) ? reported[key] : null)]))
  if (typeof declared === 'boolean') return declared && reported === true
  return LEAST_FIRST.indexOf(reported) < LEAST_FIRST.indexOf(declared) ? reported : declared
}

/** What both allow: what a running program says of itself can take an ability away, never add one. */
export const narrowCapabilities = (declared: ProviderCapabilities, reported: ProviderCapabilities): ProviderCapabilities =>
  least(declared, reported) as ProviderCapabilities
