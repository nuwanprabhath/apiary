import type { Offer, Presence, Reach, Signal } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { ActionLog } from './actionLog'
import type { Executor } from './executor'
import type { GoalBoardImpl } from './goals'
import type { PresenceSource } from './ports'
import type { ProactiveService } from './proactiveService'
import type { ItemState } from './snapshot'
import type { Brief } from './slackFormat'

/** Keeps the signals a wake may carry: none about a session the helpers may not read. */
export const readableBy = (mayRead: (sessionId: string) => boolean) => ({ signal: { subject } }: { signal: Signal }): boolean =>
  subject.type !== 'session' || mayRead(subject.id)

export const isGone = (p: Presence): boolean => p.kind === 'away' || p.kind === 'outsideHours'

export interface Deliver {
  inApp(offer: Offer, notify: boolean): void
  slack(offer: Offer): Promise<void>
  slackBatch(offers: Offer[]): Promise<void>
  brief(b: Brief, reach: Reach): Promise<void>
  /** What came of an offer that has a Slack post, as a reply in its thread. */
  report(offer: Offer, text: string): Promise<void>
  awayCard(text: string): void
}

export interface EngineDeps {
  service: ProactiveService
  executor: Pick<Executor, 'executeOutcome' | 'reserve'>
  goals: GoalBoardImpl
  actions: ActionLog
  presence: PresenceSource
  seenAt: (sessionId: string) => number | null
  settings: () => ProactiveSettings
  /** Sends one proactive turn to Regent; resolves when it is queued. Gated by `proactiveRegent` at the call site. */
  wake: (text: string, shown?: string) => Promise<void>
  deliver: Deliver
  itemStates: () => ItemState[]
  sessions: () => { id: string; title: string; status: string }[]
  allows: (feature: 'proactiveRegent' | 'proactiveSlack') => boolean
  /** True while the 5-hour usage is at or above Regent's `pauseAboveUsagePercent`; the situation review waits. */
  usagePaused: () => boolean
  /** Whether the helpers may read a session: a signal about one they may not never reaches a wake. */
  mayRead: (sessionId: string) => boolean
  now: () => number
  /** How long signals are batched before one wake; 30 s unless a test sets it. */
  batchMs?: number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (t: unknown) => void
}
