import { JsonStore } from '../fs/jsonStore'
import {
  isActionEvent, isActivityEntry, isCheckBack, isGoal, isOffer, isOfferEvidence,
  type ActionEvent, type ActivityEntry, type CheckBack, type Goal, type Offer, type OfferEvidence,
} from '@shared/domain/proactive'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { log } from '../log/logger'
import { compact } from './compaction'

export interface ProactiveData {
  offers: Offer[]
  evidence: OfferEvidence[]
  goals: Goal[]
  checkBacks: CheckBack[]
  activity: ActivityEntry[]
  /** When each routine last ran, by routine id. */
  routineRuns: Record<string, number>
  /** The agents' read_api token, sealed by `CodeCipher`. Never sent to a renderer. */
  agentToken: string | null
  /** Sessions Regent started to investigate an offer; they launch read-only (`investigations.ts`). */
  investigations: InvestigationMark[]
  /** What the MR desk's signals last said, by kind and MR (`signalLatch.ts`): a signal passes only when new or changed. */
  seenSignals: Record<string, string>
}
/** `endedAt`: when its session ended (its slot is free from then); the restriction stays until the store no longer knows the session. */
export interface InvestigationMark { sessionId: string; offerId: string; startedAt: number; endedAt?: number }
export interface ActionData { events: ActionEvent[] }

const nothingStored = (): ProactiveData => ({ offers: [], evidence: [], goals: [], checkBacks: [], activity: [], routineRuns: {}, agentToken: null, investigations: [], seenSignals: {} })
const isMark = (v: unknown): v is InvestigationMark =>
  isRecord(v) && typeof v.sessionId === 'string' && typeof v.offerId === 'string' && typeof v.startedAt === 'number'
  && (v.endedAt === undefined || typeof v.endedAt === 'number')
const runs = (v: unknown): Record<string, number> =>
  (isRecord(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number')) : {})
const texts = (v: unknown): Record<string, string> =>
  (isRecord(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {})
const entries = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Saves are coalesced to at most one per `SAVE_MS` for each file. */
export const SAVE_MS = 2000

type Which = 'main' | 'actions'

/** Two private files: the working state and the action log. */
export class ProactiveStore {
  private readonly main: JsonStore<ProactiveData>
  private readonly actions: JsonStore<ActionData>
  private data: ProactiveData
  private actionData: ActionData
  /** Keys of the file this version does not know, written back as they were so a purge or a save never drops them. */
  private extras: Record<string, unknown> = {}
  private readonly timers: Record<Which, ReturnType<typeof setTimeout> | null> = { main: null, actions: null }
  /** Set by an update, cleared by a save that worked: a failed save leaves it for the next flush. */
  private readonly dirty: Record<Which, boolean> = { main: false, actions: false }

  constructor(
    files: { main: string; actions: string },
    private readonly options: { compact?: (d: ProactiveData, a: ActionData) => void; retentionDays?: () => number } = {},
  ) {
    const dropped: Record<string, number> = {}
    const kept = <T>(raw: Record<string, unknown>, key: string, ok: (v: unknown) => v is T): T[] => {
      const all = entries(raw[key])
      const good = all.filter(ok)
      if (good.length < all.length) dropped[key] = all.length - good.length
      return good
    }
    this.main = new JsonStore<ProactiveData>({
      file: files.main, version: 1, private: true, fallback: nothingStored,
      parse: (raw) => (isRecord(raw) ? this.keepingExtras(raw, {
        offers: kept(raw, 'offers', isOffer), evidence: kept(raw, 'evidence', isOfferEvidence), goals: kept(raw, 'goals', isGoal),
        checkBacks: kept(raw, 'checkBacks', isCheckBack), activity: kept(raw, 'activity', isActivityEntry),
        routineRuns: runs(raw.routineRuns),
        agentToken: typeof raw.agentToken === 'string' ? raw.agentToken : null,
        investigations: entries(raw.investigations).filter(isMark),
        seenSignals: texts(raw.seenSignals),
      }, dropped) : nothingStored()),
    })
    this.actions = new JsonStore<ActionData>({
      file: files.actions, version: 1, private: true, fallback: () => ({ events: [] }),
      parse: (raw) => ({ events: isRecord(raw) ? entries(raw.events).filter(isActionEvent) : [] }),
    })
    this.data = this.main.load()
    this.actionData = this.actions.load()
  }

  private keepingExtras(raw: Record<string, unknown>, known: ProactiveData, lost: Record<string, number>): ProactiveData {
    // A record its guard refuses is dropped; say so, or a tool and a guard that disagree lose data unseen at the next start.
    if (Object.keys(lost).length > 0) log.warn('proactive', 'records dropped on load', { ...lost })
    this.extras = Object.fromEntries(Object.entries(raw).filter(([k]) => !(k in known)))
    return known
  }

  read(): ProactiveData { return this.data }
  readActions(): ActionData { return this.actionData }
  update(fn: (d: ProactiveData) => ProactiveData): void { this.data = fn(this.data); this.schedule('main') }
  updateActions(fn: (a: ActionData) => ActionData): void { this.actionData = fn(this.actionData); this.schedule('actions') }

  /**
   * Empties the personal collections and the agent token, and writes at once. Every other key keeps its
   * value: the investigation marks (a safety restriction holding only session ids) and any key unknown here.
   */
  clearAll(): void {
    this.data = { ...this.data, offers: [], evidence: [], goals: [], checkBacks: [], activity: [], routineRuns: {}, agentToken: null, seenSignals: {} }
    this.actionData = { events: [] }
    this.dirty.main = true
    this.dirty.actions = true
    this.flush()
  }

  /** Bounds both files by the retention in force and writes at once; returns how many entries went. */
  compactNow(): number {
    const count = (): number => this.data.offers.length + this.data.evidence.length + this.data.goals.length + this.data.activity.length + this.actionData.events.length
    const before = count()
    this.compactInPlace()
    this.dirty.main = true
    this.dirty.actions = true
    this.flush()
    return Math.max(0, before - count())
  }

  /** Writes anything not yet saved, now (quit, purge, export). */
  flush(): void {
    for (const k of ['main', 'actions'] as const) {
      const t = this.timers[k]
      if (t !== null) { clearTimeout(t); this.timers[k] = null }
      if (this.dirty[k]) this.write(k)
    }
  }

  private compactInPlace(): void {
    if (this.options.compact !== undefined) this.options.compact(this.data, this.actionData)
    else compact(this.data, this.actionData, Date.now(), this.options.retentionDays?.() ?? 30)
  }

  private schedule(k: Which): void {
    this.dirty[k] = true
    if (this.timers[k] !== null) return
    this.timers[k] = setTimeout(() => { this.timers[k] = null; this.write(k) }, SAVE_MS)
  }

  /** A failed save is logged and keeps the data; it must never throw out of a timer. */
  private write(k: Which): void {
    try {
      this.compactInPlace()
      if (k === 'main') this.main.save({ ...this.extras, ...this.data })
      else this.actions.save(this.actionData)
      this.dirty[k] = false
    } catch (e) {
      log.warn('proactive', 'save failed', { file: k, error: errorMessage(e) })
    }
  }
}
