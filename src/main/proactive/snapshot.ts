import { fenceLine, oneLine } from '@shared/text'
import { agentClock, agentTime } from '@shared/time'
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
  /** Offers answered, run, expired or replaced after this time are listed as settled; null lists none. */
  settledSince?: number | null
}

const LIMIT = 6000
/** The head (everything above the signals) leaves the rest of the limit to the signals. */
const HEAD_LIMIT = 4000
const FIELD_CUT = 80
const UNTRUSTED_CUT = 400
const WATCHING_SHOWN = 3
const CAPS = { goals: 20, items: 30, offers: 15, sessions: 15 } as const
const SECTIONS_AFTER_HEADER = 40
const CLOCK = /^now: .*\n/
/** The settled lines: news for this wake, never a reason for another. */
const SETTLED = /^settled since your last wake:\n(?:- .*\n)*/m
const REPORT_CUT = 200

const field = (s: string): string => oneLine(s, FIELD_CUT)
const facts = (f: Record<string, string | number | boolean>): string => Object.entries(f).map(([k, v]) => `${field(k)}=${field(String(v))}`).join(' ')
const key = (s: SubjectRef): string => field(subjectKey(s))
const presenceText = (p: Presence): string => {
  switch (p.kind) {
    case 'here': return 'here'
    case 'inApiary': return 'inApiary'
    case 'away': return `away ${p.reason}`
    case 'outsideHours': return `outsideHours ${p.reason}`
  }
}

function signalLines(s: Signal): string[] {
  const head = `${field(s.id)} ${s.kind} ${key(s.subject)}${Object.keys(s.facts).length > 0 ? ` · ${facts(s.facts)}` : ''}`
  if (s.untrustedText === undefined) return [head]
  return [head, fenceLine(s.untrustedText, UNTRUSTED_CUT)]
}

/** Header, then whole lines up to the section's cap and the head's budget; the rest is one "... N more" line. */
function section(out: string[], used: { n: number }, name: string, label: string, lines: string[], cap: number, after: number): void {
  out.push(`${name}:`)
  used.n += name.length + 2
  let shown = 0
  for (const line of lines) {
    const more = `... ${String(lines.length - shown)} more ${label}`.length + 1
    if (shown >= cap || used.n + line.length + 1 + more + after * SECTIONS_AFTER_HEADER > HEAD_LIMIT) break
    out.push(line)
    used.n += line.length + 1
    shown++
  }
  if (shown < lines.length) {
    const line = `... ${String(lines.length - shown)} more ${label}`
    out.push(line)
    used.n += line.length + 1
  }
}

/** What Regent reads at each wake: ids and states only, the clock line first, untrusted text fenced. */
/** When an offer last changed: its last answer or report, or its expiry once past. */
function settledAt(o: Offer, now: number): number {
  const times = [...o.answers.map((a) => a.at), ...o.reports.map((r) => r.at), ...(o.state === 'expired' && o.expiresAt <= now ? [o.expiresAt] : [])]
  return times.length === 0 ? 0 : Math.max(...times)
}

function settledLines(offers: Offer[], since: number, now: number): string[] {
  return offers
    .filter((o) => o.state !== 'offered' && settledAt(o, now) > since)
    .sort((a, b) => settledAt(a, now) - settledAt(b, now))
    .slice(-CAPS.offers)
    .map((o) => {
      const report = o.reports.at(-1)
      return `- ${field(o.id)} [${o.state}] ${field(o.summary)}${report === undefined ? '' : ` · result: ${fenceLine(report.text, REPORT_CUT)}`}`
    })
}

export function buildSnapshot(i: SnapshotInput): string {
  const settled = i.settledSince === undefined || i.settledSince === null ? [] : settledLines(i.offers, i.settledSince, i.now)
  const head: string[] = [agentClock(i.now), ...(settled.length > 0 ? ['settled since your last wake:', ...settled] : []), `presence: ${presenceText(i.presence)}`]
  const used = { n: head.join('\n').length + 1 }
  const goalLine = (g: Goal): string => {
    const shown = g.watching.slice(0, WATCHING_SHOWN).map(key).join(' ')
    const extra = g.watching.length > WATCHING_SHOWN ? ` +${String(g.watching.length - WATCHING_SHOWN)}` : ''
    return `${field(g.id)} [${g.status}] ${field(g.title)}${g.deadline === undefined ? '' : `, due ${agentTime(g.deadline)}`}${g.watching.length > 0 ? ` · watching ${shown}${extra}` : ''}`
  }
  section(head, used, 'goals', 'goals', i.goals.map(goalLine), CAPS.goals, 3)
  section(head, used, 'items', 'items', i.items.map((t) => `${key(t.subject)} ${field(t.state)} since ${agentTime(t.since)}${Object.keys(t.facts).length > 0 ? ` · ${facts(t.facts)}` : ''}`), CAPS.items, 2)
  section(head, used, 'offers', 'offers', i.offers.filter((o) => o.state === 'offered').map((o) => `${field(o.id)} [${o.state}, ${o.importance}] ${field(o.summary)}`), CAPS.offers, 1)
  section(head, used, 'sessions', 'sessions', i.sessions.map((s) => `${field(s.id)} ${field(s.status)} "${field(s.title)}"`), CAPS.sessions, 0)
  head.push('signals:')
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
  return out
}

/** True when the situation differs, not merely the clock. */
export function snapshotChanged(prev: string | null, next: string): boolean {
  const bare = (s: string): string => s.replace(CLOCK, '').replace(SETTLED, '')
  return prev === null || bare(prev) !== bare(next)
}
