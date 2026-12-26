import type { SessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'

export interface JournalHead {
  sessionId: SessionId
  cwd: string
  title: string | null
  startedAtMs: number
}

/** `kept`: the replay lacks something the file holds. `rewritten`: an earlier part differed, and nothing was missing. */
export type Reconciled = 'same' | 'appended' | 'rewritten' | 'kept'

/** The one writer of a non-Claude conversation file. Text goes to disk, never to the log. */
export interface SessionJournal {
  /** Creates the file if it is not there; its first line makes the session listable. */
  create(head: JournalHead): Promise<void>
  /** Cuts a half-written last line first, and writes the title again so a long file keeps it. */
  append(sessionId: SessionId, messages: readonly TranscriptMessage[]): Promise<void>
  setTitle(sessionId: SessionId, title: string): Promise<void>
  /**
   * Brings a full replay into the file. When the replay lacks something the file holds, everything held
   * stays and what is new follows it. Known messages keep their time; a new one without a time gets `updatedAtMs`.
   */
  reconcile(sessionId: SessionId, replay: readonly TranscriptMessage[], updatedAtMs: number): Promise<Reconciled>
  /** Keeps the session listed and removes its text. */
  trim(sessionId: SessionId): Promise<void>
}

/** What Apiary remembers of a session its provider forgets (table `session_engine`). */
export interface EngineState {
  /** The journal lacks messages: head only, trimmed, a turn that never finished, or used in a terminal since. */
  needsLoad: boolean
  model: string | null
  effort: string | null
  permissionMode: string | null
}

export interface EngineStates {
  of: (sessionId: SessionId) => EngineState | null
  update: (sessionId: SessionId, patch: Partial<EngineState>) => void
  /** A terminal of Apiary's has had it since Apiary started. */
  ranInTerminal: (sessionId: SessionId) => boolean
}
