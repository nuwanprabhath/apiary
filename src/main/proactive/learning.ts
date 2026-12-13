import { COULD_NOT_ACT_PREFIX, hasEnforcedScope, isFailureKind, type ActionEvent, type LearnedRule, type Offer, type OfferEvidence, type RuleSuggestion } from '@shared/domain/proactive'

export const LEARN_DAY_MS = 86_400_000
const LEARN_WINDOW_MS = 30 * LEARN_DAY_MS
const APPROVALS_NEEDED = 3
const OWN_DAYS_NEEDED = 4

type SuggestedRule = RuleSuggestion['rule']

function failureKindOf(why: string): string {
  const hit = /timeout|offline|infra|regression/.exec(why)?.[0]
  return hit === 'offline' ? 'offlineFlake' : (hit ?? '')
}

/** "group|project|failureKind"; empty parts when unknown. */
export function scopeKeyOf(o: Offer): string {
  const a = o.choices[o.chosen ?? 0]
  const project = a?.kind === 'ciJob' ? a.project
    : (o.subject.type === 'job' || o.subject.type === 'pipeline' || o.subject.type === 'mr' ? o.subject.project : '')
  return `${o.group}|${project}|${failureKindOf(o.why)}`
}

/** The text a run that threw is reported with (`Executor`); such a run is no evidence for a rule. */
export const FAILED_RUN_PREFIX = 'Failed: '

const neverRan = (o: Offer): boolean => o.reports.some((r) => r.text.startsWith(FAILED_RUN_PREFIX) || r.text.startsWith(COULD_NOT_ACT_PREFIX))

/** What an offer says about the person's wishes: only an approval whose action then ran, or is running, counts as one. */
export function learnedOutcome(o: Offer): OfferEvidence['outcome'] {
  switch (o.state) {
    case 'reported': return neverRan(o) ? 'withdrawn' : 'approved'
    case 'approved': case 'delegated': return 'approved'
    case 'declined': return 'declined'
    case 'superseded': return 'superseded'
    case 'expired': return 'expired'
    case 'withdrawn': case 'offered': case 'edited': return 'withdrawn'
  }
}

/**
 * Only a CI rule with a project is ever suggested: the gate holds a call to its project, while a
 * session, start or investigation rule has no scope the gate can hold it to.
 */
function ruleFor(key: string): SuggestedRule | null {
  const [group, project = '', failureKind = ''] = key.split('|')
  if (group !== 'ciWrite' || project === '') return null
  const scope = { project, ...(isFailureKind(failureKind) ? { failureKind } : {}) }
  if (!hasEnforcedScope(scope)) return null
  return { group, mode: 'act', scope, evidence: { offerIds: [], actionIds: [] } }
}

const covered = (rules: LearnedRule[], r: SuggestedRule): boolean =>
  rules.some((x) => x.group === r.group && x.scope.project === r.scope.project && x.scope.failureKind === r.scope.failureKind)

function question(r: SuggestedRule): string {
  const kind = r.scope.failureKind === 'timeout' ? 'timed-out ' : r.scope.failureKind === 'offlineFlake' ? 'offline flaky ' : ''
  const what = r.group === 'ciWrite' ? `Retry ${kind}${kind === '' ? 'failed ' : ''}jobs` : `Do "${r.group}" actions`
  return `${what}${r.scope.project === undefined ? '' : ` on ${r.scope.project}`} without asking from now on?`
}

const suggestionId = (key: string): string => `sug-${key.replace(/[|/]/g, '-')}`

export function suggest(i: { evidence: OfferEvidence[]; offers: Offer[]; actions: ActionEvent[]; rules: LearnedRule[]; now: number }): RuleSuggestion[] {
  const since = i.now - LEARN_WINDOW_MS
  const byKey = new Map<string, { approved: string[]; declined: number }>()
  const note = (key: string, id: string, outcome: OfferEvidence['outcome']): void => {
    const e = byKey.get(key) ?? { approved: [], declined: 0 }
    if (outcome === 'approved') e.approved.push(id)
    if (outcome === 'declined') e.declined += 1
    byKey.set(key, e)
  }
  for (const e of i.evidence) if (e.at >= since) note(e.scopeKey, e.id, e.outcome)
  for (const o of i.offers) {
    if (o.createdAt < since || o.autonomous) continue
    const outcome = learnedOutcome(o)
    if (outcome === 'declined' || (outcome === 'approved' && o.chosen !== null)) note(scopeKeyOf(o), o.id, outcome)
  }
  const out = new Map<string, RuleSuggestion>()
  for (const [key, e] of byKey) {
    const rule = ruleFor(key)
    if (rule === null || e.declined > 0 || e.approved.length < APPROVALS_NEEDED || covered(i.rules, rule)) continue
    out.set(suggestionId(key), { id: suggestionId(key), rule: { ...rule, evidence: { offerIds: e.approved, actionIds: [] } }, question: question(rule) })
  }
  const ownDays = new Map<string, Set<string>>()
  for (const a of i.actions) {
    if (a.at < since || a.kind !== 'jobRetried' || a.subject.type !== 'job') continue
    const key = `ciWrite|${a.subject.project}|${a.label ?? ''}`
    const days = ownDays.get(key) ?? new Set<string>()
    days.add(new Date(a.at).toDateString())
    ownDays.set(key, days)
  }
  for (const [key, days] of ownDays) {
    const rule = ruleFor(key)
    if (rule === null || days.size < OWN_DAYS_NEEDED || covered(i.rules, rule) || out.has(suggestionId(key))) continue
    out.set(suggestionId(key), { id: suggestionId(key), rule, question: question(rule) })
  }
  return [...out.values()]
}

/** A decline of something an act rule would have allowed turns that rule back to ask. */
export function backOff(rules: LearnedRule[], declined: Offer): { rules: LearnedRule[]; note: string | null } {
  const a = declined.choices.at(0)
  if (a === undefined) return { rules, note: null }
  const group = declined.group
  const project = a.kind === 'ciJob' ? a.project : undefined
  let changed = false
  const next = rules.map((r) => {
    if (r.mode === 'act' && r.group === group && (r.scope.project === undefined || r.scope.project === project)) { changed = true; return { ...r, mode: 'ask' as const } }
    return r
  })
  if (!changed) return { rules, note: null }
  return { rules: next, note: `You declined something I was allowed to do without asking, so I will ask again for "${group}"${project === undefined ? '' : ` on ${project}`}.` }
}
