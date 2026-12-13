import type { SessionId } from '@shared/domain/ids'
import type { ChoiceTarget, Goal, Offer, OfferAction, OfferAnswer } from '@shared/domain/proactive'
import type { RepoWebLocation } from '@shared/mentions/repoWebLocation'
import type { SessionDriver } from '../driving/sessionDriver'
import type { ResidentService } from '../residents/residentService'
import type { SlackBridge } from '../slack/slackBridge'

/** Where the desk's `#12` and `!34` can point. */
export interface DeskRepos {
  /** The web page of a session's repository, from its `origin` remote. */
  ofSession(sessionId: SessionId): Promise<RepoWebLocation | null>
  /** The MR desk's configured GitLab project, or null with none. */
  mrDesk(): RepoWebLocation | null
}

/** A process Apiary started that the system killed (`exec/processIsolation.ts`'s `ProcessKill`). */
export interface DeskMemoryKill { owner: { kind: 'terminal' | 'chat' | 'resident'; ref: string }; cause: 'memory' | 'outside'; at: number }
/** A memory sample taken under pressure (`exec/memoryWatch.ts`'s `MemorySample`). */
export interface DeskMemorySample { pressure: number | null; apiaryMb: number; mainHeap: { usedMb: number; limitMb: number }; pressureHigh: boolean; heapNearLimit: boolean; processes: { owner: DeskMemoryKill['owner']; mb: number }[] }
/** The run before this one ended without quitting (`app/previousRun.ts`). */
export interface DeskPreviousRun { pid: number; endedAt: number | null; cause: 'memory' | 'unknown' }

export interface DeskMemory {
  onKilled(listener: (kill: DeskMemoryKill) => void): () => void
  onPressure(listener: (sample: DeskMemorySample) => void): () => void
  previousRun(): Promise<DeskPreviousRun | null>
}

/** What the desk needs of proactive mode: answering offers by thread, the commands, and where an offer was posted. */
export interface ProactiveDeskControl {
  offerByThread(ts: string): Offer | null
  /** A sentence to tell the owner (answered first elsewhere, a choice out of range), or null. */
  answer(id: string, a: OfferAnswer): string | null
  setOffToday(on: boolean): void
  pause(ms: number): void
  brief(): Promise<void>
  goals(): Goal[]
  recordPost(offerId: string, channel: string, ts: string): void
  /** Whether Slack text may name people (the `nameUsers` setting); false hides `@handles`. */
  nameUsers(): boolean
  /** Names a choice's target, as the offer's post did; absent where nothing is named (a test's control). */
  describe?(a: OfferAction): ChoiceTarget
}

export interface DeskParts {
  bridge: SlackBridge
  driver: SessionDriver
  residents: ResidentService
  repos: DeskRepos
  memory: DeskMemory
  /** Null with proactive mode off. */
  proactive: ProactiveDeskControl | null
}

/** One piece of the desk: it hangs its handlers and listeners on the parts and returns how to remove them. */
export type DeskPiece = (parts: DeskParts) => () => void
