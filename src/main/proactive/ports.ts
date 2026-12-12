import type { CheckBack, Goal, Offer, OfferAction, Presence, Signal, SubjectRef } from '@shared/domain/proactive'

/** T3: every glab call the feature makes. */
export interface GlabRunner {
  /** `glab api graphql -f query=…` for one project; resolves with parsed JSON. */
  graphql(project: string, query: string, variables: Record<string, string | number>): Promise<unknown>
  /** An allowlisted REST read (`glab api <path>`, GET only). */
  get(path: string): Promise<unknown>
  /** T2's executor only: `glab ci retry|cancel <jobId> -R <project>` under the user's login. */
  ciJob(op: 'retry' | 'cancel', project: string, jobId: number): Promise<string>
}

/** T3: state reads the pre-flight and `gitlab_read` need. */
export interface PipelineReads {
  job(project: string, jobId: number): Promise<{ id: number; name: string; status: string; userName: string | null; pipelineId: number } | null>
}

/** T4 and T14: what the executor and watchers read about a session. */
export interface SessionReads {
  exists(sessionId: string): boolean
  /** When the session's newest turn (either side) began, or null. */
  lastTurnAt(sessionId: string): number | null
}

/** T14: runs an action through the existing driving and resident paths. */
export interface ActionRunner {
  run(action: OfferAction, offer: Offer): Promise<string>
}

/** Every watcher: where signals go. */
export type SignalSink = (signal: Signal) => void

/** T8: Regent's own check-backs. */
export interface CheckBacks {
  add(at: number, about: string, subject?: SubjectRef): CheckBack
  list(): CheckBack[]
}

/** T12: the goal board as tools and the engine use it. */
export interface GoalBoard {
  all(): Goal[]
  watched(): SubjectRef[]
}

/** T1 output, T13 input. */
export type PresenceSource = () => Presence
