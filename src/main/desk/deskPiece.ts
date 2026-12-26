import type { SessionId } from '@shared/domain/ids'
import type { Goal, Offer, OfferAnswer } from '@shared/domain/proactive'
import type { RepoWebLocation } from '@shared/mentions/repoWebLocation'
import type { SessionDriver } from '../driving/sessionDriver'
import type { ResidentService } from '../residents/residentService'
import type { SlackBridge } from '../slack/slackBridge'
import type { AloneWatches } from './aloneWatches'
import type { SentMessages } from './sentMessages'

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
  /** Remembers where an offer was posted and which of its choices that post showed in full (`shown`) or cut (`cut`). */
  recordPost(offerId: string, channel: string, ts: string, shown: { shown: number[]; cut: number[] }): void
  /** Whether the offer's current record has a post: a brief carries copies taken before their posts were recorded. */
  posted(offerId: string): boolean
  /** Whether Slack text may name people (the `nameUsers` setting); false hides `@handles`. */
  nameUsers(): boolean
  /** Whether proactive mode is on now; the commands answer "Proactive mode is off." while it is not. */
  enabled(): boolean
  /** Whether today is inside the person's holiday ("Away" in Proactive settings), whether or not proactive mode is on. */
  onHoliday(): boolean
}

/** One command-line sign-in (`accounts/terminalLogin.ts`'s `TerminalLogin`). */
export interface DeskLoginRun {
  /** The sign-in page's address once the program waits for the code; rejects with what went wrong. */
  url(timeoutMs: number): Promise<string>
  /** Types the code in; `ok` when the program says it is signed in. */
  submit(code: string, timeoutMs: number): Promise<{ ok: boolean; detail: string }>
  cancel(): void
}

/** Signing the residents' account in again from Slack. */
export interface DeskLogin {
  /** The account the residents run under, and whether a sign-in token stands in for its login. */
  account(): { label: string; token: boolean }
  start(): DeskLoginRun
}

/** Signing in Anthropic's `ant` command line from Slack (`accounts/antCli.ts`'s `AntCli`). */
export interface DeskAntLogin {
  /** Where Anthropic's `ant` is, never Apache Ant; null when this machine has none. */
  find(): Promise<string | null>
  start(bin: string): DeskLoginRun
  /** Whether the sign-in works, and which exported variables `ant` uses instead of it. */
  check(bin: string): Promise<{ ok: boolean; detail: string; overriddenBy: string[] }>
}

/** What the desk keeps across a restart (`app/regentRecordContainer.ts`). */
export interface RegentRecord { watches: AloneWatches; messages: SentMessages }

/** Which sessions the helpers may read (`providers/helperAccess.ts`). */
export interface DeskReading {
  may(sessionId: string): boolean
  /** Called when what may be read can have changed. */
  onChange(listener: () => void): () => void
}

export interface DeskParts {
  reading: DeskReading
  bridge: SlackBridge
  driver: SessionDriver
  residents: ResidentService
  repos: DeskRepos
  memory: DeskMemory
  record: RegentRecord
  /** Whether a session just escalated to Regent; asked once at its turn end, which uses the answer up. */
  escalated: (sessionId: string) => boolean
  /** Null where nothing proactive is wired (a test); whether the mode is on is `enabled()`. */
  proactive: ProactiveDeskControl | null
  /** Null where nothing can sign in (a test). */
  login: DeskLogin | null
  /** Null where nothing can sign in (a test). */
  antLogin: DeskAntLogin | null
}

/** One piece of the desk: it hangs its handlers and listeners on the parts and returns how to remove them. */
export type DeskPiece = (parts: DeskParts) => () => void
