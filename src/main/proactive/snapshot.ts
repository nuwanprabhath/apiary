import { subjectKey, type Goal, type Offer, type Presence, type Signal, type SubjectRef } from '@shared/domain/proactive'

export interface ItemState { subject: SubjectRef; state: string; since: number; facts: Record<string, string | number | boolean> }

export interface SnapshotInput {
  goals: Goal[]
  items: ItemState[]
  offers: Offer[]
  sessions: { id: string; title: string; status: string }[]
  signals: Signal[]
  presence: Presence
  now: number
}

const LIMIT = 6000
const UNTRUSTED_CUT = 400
const TITLE_CUT = 80
const CLOCK = /^now: .*\n/

const hhmm = (ms: number): string => new Date(ms).toISOString().slice(11, 16)
const facts = (f: Record<string, string | number | boolean>): string => Object.entries(f).map(([k, v]) => `${k}=${String(v)}`).join(' ')
const presenceText = (p: Presence): string => {
  switch (p.kind) {
    case 'here': return 'here'
    case 'inApiary': return 'inApiary'
    case 'away': return `away ${p.reason}`
    case 'outsideHours': return `outsideHours ${p.reason}`
  }
}

function signalLines(s: Signal): string[] {
  const head = `${s.id} ${s.kind} ${subjectKey(s.subject)}${Object.keys(s.facts).length > 0 ? ` · ${facts(s.facts)}` : ''}`
  if (s.untrustedText === undefined) return [head]
  return [head, `<<<UNTRUSTED ${s.untrustedText.slice(0, UNTRUSTED_CUT).replace(/>>>/g, '>> >')} >>>`]
}

/** What Regent reads at each wake: ids and states only, the clock line first, untrusted text fenced. */
export function buildSnapshot(i: SnapshotInput): string {
  const head: string[] = [
    `now: ${new Date(i.now).toISOString()}`,
    `presence: ${presenceText(i.presence)}`,
    'goals:',
    ...i.goals.map((g) => `${g.id} [${g.status}] ${g.title}${g.deadline === undefined ? '' : `, due ${hhmm(g.deadline)}`}${g.watching.length > 0 ? ` · watching ${g.watching.map(subjectKey).join(' ')}` : ''}`),
    'items:',
    ...i.items.map((t) => `${subjectKey(t.subject)} ${t.state} since ${hhmm(t.since)}${Object.keys(t.facts).length > 0 ? ` · ${facts(t.facts)}` : ''}`),
    'offers:',
    ...i.offers.filter((o) => o.state === 'offered').map((o) => `${o.id} [${o.state}, ${o.importance}] ${o.summary}`),
    'sessions:',
    ...i.sessions.map((s) => `${s.id} ${s.status} "${s.title.slice(0, TITLE_CUT)}"`),
    'signals:',
  ]
  let out = head.join('\n')
  let shown = 0
  for (const s of i.signals) {
    const next = `${out}\n${signalLines(s).join('\n')}`
    const reserve = `\n... ${String(i.signals.length - shown)} more signals`.length
    if (next.length + reserve > LIMIT) break
    out = next
    shown++
  }
  if (shown < i.signals.length) out += `\n... ${String(i.signals.length - shown)} more signals`
  return out.slice(0, LIMIT)
}

/** True when the situation differs, not merely the clock. */
export function snapshotChanged(prev: string | null, next: string): boolean {
  return prev === null || prev.replace(CLOCK, '') !== next.replace(CLOCK, '')
}
