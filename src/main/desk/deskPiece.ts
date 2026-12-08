import type { SessionId } from '@shared/domain/ids'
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
export interface DeskMemorySample { pressure: number | null; apiaryMb: number; processes: { owner: DeskMemoryKill['owner']; mb: number }[] }
/** The run before this one ended without quitting (`app/previousRun.ts`). */
export interface DeskPreviousRun { pid: number; endedAt: number | null; cause: 'memory' | 'unknown' }

/** What the desk hears about memory: kills, pressure, and how the last run ended. */
export interface DeskMemory {
  onKilled(listener: (kill: DeskMemoryKill) => void): () => void
  onPressure(listener: (sample: DeskMemorySample) => void): () => void
  previousRun(): Promise<DeskPreviousRun | null>
}

/** What every desk piece works over: the Slack connection, the session driver, the residents, the repositories and memory. */
export interface DeskParts {
  bridge: SlackBridge
  driver: SessionDriver
  residents: ResidentService
  repos: DeskRepos
  memory: DeskMemory
}

/** One piece of the desk: it hangs its handlers and listeners on the parts and returns how to remove them. */
export type DeskPiece = (parts: DeskParts) => () => void
