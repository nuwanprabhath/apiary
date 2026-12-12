import type { CheckBack, Goal, Offer, OfferAction, Presence, Signal, SubjectRef } from '@shared/domain/proactive'

/** Every glab call the feature makes. */
export interface GlabRunner {
  /** `glab api graphql -f query=…` for one project; resolves with parsed JSON. */
  graphql(project: string, query: string, variables: Record<string, string | number>): Promise<unknown>
  /** An allowlisted REST read (`glab api <path>`, GET only). */
  get(path: string): Promise<unknown>
  /** The executor only: `glab ci retry|cancel <jobId> -R <project>` under the user's login. */
  ciJob(op: 'retry' | 'cancel', project: string, jobId: number): Promise<string>
}

/** State reads the pre-flight and `gitlab_read` need. */
export interface PipelineReads {
  job(project: string, jobId: number): Promise<{ id: number; name: string; status: string; userName: string | null; pipelineId: number } | null>
}

/** What the executor and watchers read about a session. */
export interface SessionReads {
  exists(sessionId: string): boolean
  /** When the session's newest turn (either side) began, or null. */
  lastTurnAt(sessionId: string): number | null
}

/** Runs an action through the existing driving and resident paths. */
export interface ActionRunner {
  run(action: OfferAction, offer: Offer): Promise<string>
}

/** Every watcher: where signals go. */
export type SignalSink = (signal: Signal) => void

/** Regent's own check-backs. */
export interface CheckBacks {
  add(at: number, about: string, subject?: SubjectRef): CheckBack
  list(): CheckBack[]
}

/** The goal board as tools and the engine use it. */
export interface GoalBoard {
  all(): Goal[]
  watched(): SubjectRef[]
}

export type PresenceSource = () => Presence
