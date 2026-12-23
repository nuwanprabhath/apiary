import { isRecord } from '@shared/guards'

interface WithId { id: string }
/** Where the whole ids are; `ToolDeps` is one. */
export interface IdSources {
  sessionsStarting?(start: string): string[]
  proactive?: () => { recent(): WithId[]; goals: { all(): WithId[] }; checkBacks?(): WithId[]; routines(): WithId[] } | null
  escalations?: () => { list(status: 'all'): WithId[] } | null
}

/** What an id names. A person, and so an agent, writes the start of a long one: `a0c3ffac`. */
type IdOf = 'session' | 'offer' | 'goal' | 'checkBack' | 'escalation' | 'routine'

/** The arguments that name one thing whatever the tool. */
export const ID_ARGS: Readonly<Record<string, IdOf>> = { sessionId: 'session', offerId: 'offer', goalId: 'goal', replaces: 'checkBack' }
/** What a tool's own `id` is. */
export const OWN_ID: Readonly<Record<string, IdOf>> = { update_goal: 'goal', answer_escalation: 'escalation', set_routine: 'routine' }
/** What a subject's `id` is, by its `type`; the other types' ids are GitLab's numbers. */
const SUBJECT_IDS: Readonly<Record<string, IdOf>> = { session: 'session', goal: 'goal', checkBack: 'checkBack', routine: 'routine' }

/** Eight characters of a UUID or more: fewer could be a word. */
const ID_START = /^[0-9a-f]{8}[0-9a-f-]*$/i
const FULL_LENGTH = 36
const NOUN: Record<IdOf, string> = { session: 'sessions', offer: 'offers', goal: 'goals', checkBack: 'check-backs', escalation: 'escalations', routine: 'routines' }

function candidates(of: IdOf, short: string, deps: IdSources): string[] {
  const proactive = deps.proactive?.() ?? null
  const ids = {
    session: () => deps.sessionsStarting?.(short) ?? [],
    offer: () => (proactive?.recent() ?? []).map((o) => o.id),
    goal: () => (proactive?.goals.all() ?? []).map((g) => g.id),
    checkBack: () => (proactive?.checkBacks?.() ?? []).map((c) => c.id),
    escalation: () => (deps.escalations?.()?.list('all') ?? []).map((e) => e.id),
    routine: () => (proactive?.routines() ?? []).map((r) => r.id),
  }[of]()
  return ids.filter((id) => id.startsWith(short))
}

/** More than one thing starts with the short id: said to the agent, never guessed. */
class Ambiguous extends Error {}

function full(of: IdOf, value: unknown, deps: IdSources): unknown {
  if (typeof value !== 'string' || value.length >= FULL_LENGTH || !ID_START.test(value)) return value
  const short = value.toLowerCase()
  const found = candidates(of, short, deps)
  if (found.includes(short) || found.length === 0) return value
  if (found.length > 1) throw new Ambiguous(`${String(found.length)} ${NOUN[of]} start with ${value}: give the whole id (${found.slice(0, 5).join(', ')}).`)
  return found[0]
}

function walk(v: unknown, own: IdOf | undefined, deps: IdSources): unknown {
  if (Array.isArray(v)) return v.map((x) => walk(x, undefined, deps))
  if (!isRecord(v)) return v
  const id = own ?? (typeof v.type === 'string' ? SUBJECT_IDS[v.type] : undefined)
  return Object.fromEntries(Object.entries(v).map(([k, x]) => {
    const of = k === 'id' ? id : ID_ARGS[k]
    return [k, of === undefined ? walk(x, undefined, deps) : full(of, x, deps)]
  }))
}

/**
 * A call's arguments with each id written short made whole, wherever it stands in them, or a sentence
 * when it fits more than one thing. One that fits nothing stays as it came: the tool says it is unknown.
 */
export function withFullIds(tool: string, args: Record<string, unknown>, deps: IdSources): Record<string, unknown> | string {
  try {
    return walk(args, OWN_ID[tool], deps) as Record<string, unknown>
  } catch (e) {
    if (e instanceof Ambiguous) return e.message
    throw e
  }
}
