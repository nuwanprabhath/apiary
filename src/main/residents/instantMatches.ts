import type { SessionHit } from '@shared/domain/residents'
import { refsInQuery } from '../search/refs'

/**
 * Which of the index's matches a message gets at once: only `ref` hits when it names a ref
 * (`!1175`, `ABC-123`, an MR link), the top three when a short message opens by asking for a session, and
 * none otherwise, so a question or an instruction never shows unrelated sessions.
 */
export type InstantMatchPolicy = { kind: 'none' } | { kind: 'refs' } | { kind: 'lookup'; words: string[] }

/** A message asks for a session when it is short and opens by asking for one. */
const LOOKUP_START_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:open|bring up|pull up|show me|find the session|find my session|which session|where did|where was|look for|the session)\b/i
const LOOKUP_MAX_WORDS = 12
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'we', 'i', 'me', 'my', 'it', 'is', 'was', 'that',
  'where', 'which', 'what', 'session', 'sessions', 'open', 'find', 'bring', 'up', 'show', 'pull', 'look', 'did', 'can', 'you', 'please',
])

export function instantMatchPolicy(text: string): InstantMatchPolicy {
  if (refsInQuery(text).length > 0) return { kind: 'refs' }
  if (text.trim().split(/\s+/).length > LOOKUP_MAX_WORDS || !LOOKUP_START_RE.test(text)) return { kind: 'none' }
  const words = (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOP_WORDS.has(w))
  return { kind: 'lookup', words }
}

/** The index is asked for more than the three shown, so dropping weak title hits still leaves some. */
const INSTANT_CANDIDATES = 6

/** What a message sent to a resident answers with at once: none unless its kind has `instantMatches` and the index is there. */
export async function instantMatchesFor(text: string, enabled: boolean, knowledge: { find: (q: string, limit: number) => Promise<readonly SessionHit[]> } | null): Promise<SessionHit[]> {
  const policy = enabled ? instantMatchPolicy(text) : { kind: 'none' as const }
  if (knowledge === null || policy.kind === 'none') return []
  return instantHits(policy, await knowledge.find(text, INSTANT_CANDIDATES))
}

/** The hits a policy keeps: a `title` hit only when its title has every word the message asked for. */
export function instantHits(policy: InstantMatchPolicy, hits: readonly SessionHit[]): SessionHit[] {
  if (policy.kind === 'none') return []
  if (policy.kind === 'refs') return hits.filter((h) => h.reason === 'ref')
  return hits.filter((h) => {
    if (h.reason !== 'title') return true
    const title = h.title.toLowerCase()
    return policy.words.every((w) => title.includes(w))
  }).slice(0, 3)
}
