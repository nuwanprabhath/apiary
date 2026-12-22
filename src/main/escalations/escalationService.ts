import { randomBytes } from 'node:crypto'
import { agentTime, DAY_MS } from '@shared/time'
import { fenceBlock, fenceLine } from '@shared/text'
import type { DeliveredResult, SendResult } from '@shared/domain/chat'
import type { Escalation, EscalationInput, EscalationKind, EscalationStatus } from '@shared/domain/escalation'
import type { JsonStore } from '../fs/jsonStore'
import type { EscalationFile } from './escalationStore'

const KEEP_NEWEST = 200
const ANSWERED_DAYS = 30
/** How long after an escalation the asking session's next turn end counts as the same news. */
const TURN_END_COVERED_MS = 60_000
export const NO_REGENT = (id: string): string => `Stored as ${id}, but no Regent is running: the owner will see it when Regent starts.`

/** `relisted`: `noteOpenTo` tells it again at every start, so the note itself is not kept for one. */
type ToRegent = (label: string, text: string, relisted: boolean) => boolean

export interface EscalationDeps {
  store: Pick<JsonStore<EscalationFile>, 'load' | 'save'>
  /** A note to the running Regent; false when none is enabled. Read late: Regent is built after the launch. */
  toRegent: () => ToRegent | null
  /** Delivers text to a session as the person would; null while the session driver is not up. */
  toSession: () => ((sessionId: string, text: string) => Promise<SendResult>) | null
  now?: () => number
}

/** A report the session sends and carries on from: nobody waits on its answer. */
const REPORT_KINDS: readonly EscalationKind[] = ['fyi', 'done']
const isReport = (e: Pick<Escalation, 'kind' | 'blocked'>): boolean => REPORT_KINDS.includes(e.kind) && !e.blocked

/** The first line of a turn about an escalation; Regent's prompt names it. */
const escalationHeader = (e: Pick<Escalation, 'id' | 'sessionId'>): string => `[Session escalation ${e.id}, session ${e.sessionId}]`

/** The turn text: facts first, then the session's own words, fenced so nothing in them reads as an instruction. */
function escalationNote(e: Escalation): string {
  const lines = [
    escalationHeader(e),
    `Kind: ${e.kind}. Urgency: ${e.urgency}. ${e.blocked ? 'The session is blocked until you answer.' : 'The session carries on without waiting.'}`,
    ...(e.deadline === null ? [] : [`Deadline: ${agentTime(Date.parse(e.deadline))}`]),
    `Session title: ${fenceLine(e.sessionTitle, 200)}`,
    `Summary: ${fenceLine(e.summary, 300)}`,
    ...(e.detail === null ? [] : [`Detail:\n${fenceBlock(e.detail, 4000)}`]),
    ...e.options.map((o, i) => `Option ${String(i + 1)}: ${fenceLine(o, 200)}`),
    isReport(e)
      ? `No answer needed (${e.kind}): answer_escalation only if you have something to tell the session. A newer escalation from the same session closes this one.`
      : 'Answer with answer_escalation (id above); list_escalations shows what is still open.',
    'If its turn ends within a minute, that is not reported separately: read_session with lastAnswer has its final answer.',
  ]
  return lines.join('\n')
}

/** Escalations from worker sessions to Regent: stored first, then delivered, answered through the asking session only. */
export class EscalationService {
  private readonly now: () => number
  /** When each session's escalation reached Regent, until its next turn end or answer. */
  private readonly taken = new Map<string, number>()
  constructor(private readonly deps: EscalationDeps) { this.now = deps.now ?? Date.now }

  private load(): Escalation[] {
    const cutoff = this.now() - ANSWERED_DAYS * DAY_MS
    return this.deps.store.load().escalations.filter((e) => e.status === 'open' || e.answeredAt === null || Date.parse(e.answeredAt) >= cutoff)
  }
  private save(list: Escalation[]): void { this.deps.store.save({ escalations: list.slice(-KEEP_NEWEST) }) }
  private patch(id: string, change: Partial<Escalation>): void {
    this.save(this.load().map((e) => (e.id === id ? { ...e, ...change } : e)))
  }

  /** Removes every escalation whose last activity is before the cutoff, open ones included; returns how many went. */
  pruneOlderThan(cutoffMs: number): number {
    const all = this.deps.store.load().escalations
    const kept = all.filter((e) => Date.parse(e.answeredAt ?? e.createdAt) >= cutoffMs)
    if (kept.length !== all.length) this.deps.store.save({ escalations: kept })
    return all.length - kept.length
  }

  /** Forgets every escalation (the purge of Regent's correspondence). */
  clear(): void { this.deps.store.save({ escalations: [] }) }

  /** Everything stored, for the export. */
  exportable(): Escalation[] { return this.deps.store.load().escalations }

  /** Stores the escalation, hands it to Regent, and says what happened. */
  escalate(from: { sessionId: string; title: string }, input: EscalationInput): string {
    const e: Escalation = {
      ...input, id: randomBytes(4).toString('hex'), sessionId: from.sessionId, sessionTitle: from.title,
      createdAt: new Date(this.now()).toISOString(), status: 'open', answer: null, answeredAt: null,
    }
    // A session's newer word replaces its unanswered reports: they stay in the record as withdrawn.
    const at = e.createdAt
    this.save([...this.load().map((x) => (x.sessionId === e.sessionId && x.status === 'open' && isReport(x) ? { ...x, status: 'withdrawn' as const, answeredAt: at } : x)), e])
    const regent = this.deps.toRegent()
    const delivered = regent !== null && regent(`Escalation: ${e.summary}`.slice(0, 120), escalationNote(e), !isReport(e))
    if (!delivered) return NO_REGENT(e.id)
    this.remember(e.sessionId)
    return `Sent to Regent as ${e.id}. ${e.blocked ? 'Wait for the answer' : 'Carry on; the answer'} arrives as a message from Regent.`
  }

  private isRecent(at: number): boolean { return this.now() - at <= TURN_END_COVERED_MS }

  private remember(sessionId: string): void {
    for (const [id, at] of this.taken) if (!this.isRecent(at)) this.taken.delete(id)
    this.taken.set(sessionId, this.now())
  }

  /** Whether Regent just heard from this session through an escalation; true at most once for each. */
  takeRecent(sessionId: string): boolean {
    const at = this.taken.get(sessionId)
    this.taken.delete(sessionId)
    return at !== undefined && this.isRecent(at)
  }

  list(status: EscalationStatus | 'all' = 'open'): Escalation[] {
    return this.load().filter((e) => status === 'all' || e.status === status)
  }

  /** Called when Regent starts: one note listing what is open; false when nothing is open or the note was refused. */
  noteOpenTo(regent: ToRegent): boolean {
    const open = this.list('open').filter((e) => !isReport(e))
    if (open.length === 0) return false
    const lines = open.map((e) => `- ${e.id} (session ${e.sessionId}, ${e.kind}, ${e.urgency}): ${fenceLine(e.summary, 300)}`)
    return regent('Open escalations', `[Session escalations waiting on an answer: ${String(open.length)}]\n${lines.join('\n')}\nAnswer each with answer_escalation. Reports (fyi, done) are not listed: list_escalations shows them.`, true)
  }

  /** Delivers the answer to the session that asked, and marks it answered. Refused for an unknown id or one not open. */
  async answer(id: string, text: string): Promise<{ ok: true; how: DeliveredResult; title: string } | { ok: false; why: string }> {
    const e = this.load().find((x) => x.id === id)
    if (e === undefined) return { ok: false, why: `No escalation ${id.slice(0, 40)}.` }
    if (e.status !== 'open') return { ok: false, why: `Escalation ${id} is already ${e.status}; it cannot be answered again.` }
    const send = this.deps.toSession()
    if (send === null) return { ok: false, why: 'Sessions cannot be reached right now.' }
    // Marked before the send, so two answers racing cannot both go out; put back when nothing was sent.
    const reopen = (): void => { this.patch(id, { status: 'open', answer: null, answeredAt: null }) }
    this.patch(id, { status: 'answered', answer: text, answeredAt: new Date(this.now()).toISOString() })
    try {
      const how = await send(e.sessionId, `[Regent, re escalation ${e.id}] ${text}`)
      if (typeof how === 'object' && 'elsewhere' in how) {
        reopen()
        return { ok: false, why: `Not answered: the session is open in ${how.elsewhere.where}, where Apiary cannot reach it, so escalation ${e.id} stays open. Answer it again once the session is closed there, or ask the owner to pass it on.` }
      }
      // What the session does with the answer is news again.
      this.taken.delete(e.sessionId)
      return { ok: true, how, title: e.sessionTitle }
    } catch (err) {
      reopen()
      throw err
    }
  }
}
