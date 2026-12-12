import { randomUUID } from 'node:crypto'
import type { Importance, Signal, SignalKind, SubjectRef } from '@shared/domain/proactive'
import type { SignalSink } from '../ports'
import { asksToContinue, lastParagraphOf, pipelineRefs } from './turnText'

const MIN_STALL_MS = 10 * 60_000

export interface SessionsWatcherDeps {
  sink: SignalSink
  now: () => number
  /** A null project is resolved by the caller from the session's origin remote before watching. */
  watchPipeline: (sessionId: string, ref: { project: string | null; id: number }) => void
  mrFollowUp: (sessionId: string, mrIid: number, pipelineId: number) => Promise<{
    descriptionHasPipeline: boolean
    draftsMentionPipeline: boolean
    reviewerAskedForPipeline: boolean
  }>
}

/** Turns what sessions do (turn ends, deaths, long silences, pipelines they start) into signals. */
export class SessionsWatcher {
  private readonly stalled = new Set<string>()

  constructor(private readonly deps: SessionsWatcherDeps) {}

  onTurnEnded(e: { sessionId: string; at: number; text: string; toolInputs: string[]; durationMs: number }): void {
    if (asksToContinue(e.text)) {
      this.emit('sessionQuestion', e.sessionId, e.at, 'important', { asks: true, durationMs: e.durationMs }, lastParagraphOf(e.text))
    }
    for (const ref of pipelineRefs(e.text, e.toolInputs)) {
      this.deps.watchPipeline(e.sessionId, ref)
    }
  }

  onDied(e: { sessionId: string; at: number; midTurn: boolean }): void {
    if (e.midTurn) this.emit('sessionDied', e.sessionId, e.at, 'important', { midTurn: true })
  }

  onTurnRunning(e: { sessionId: string; startedAt: number; lastOutputAt: number; now: number; usualMs: number | null }): void {
    const limit = Math.max(2 * (e.usualMs ?? 0), MIN_STALL_MS)
    const key = `${e.sessionId}:${String(e.startedAt)}`
    if (e.now - e.lastOutputAt <= limit || this.stalled.has(key)) return
    this.stalled.add(key)
    this.emit('sessionStalled', e.sessionId, e.now, 'important', { silentMs: e.now - e.lastOutputAt, startedAt: e.startedAt })
  }

  /** Resolves after `mrFollowUp` answers; the caller handles a rejection (`fireAndForget`). */
  async onPipelineFinished(e: { sessionId: string; project: string; pipelineId: number; mrIid: number | null }): Promise<void> {
    if (e.mrIid === null) return
    const f = await this.deps.mrFollowUp(e.sessionId, e.mrIid, e.pipelineId)
    if (f.descriptionHasPipeline && f.draftsMentionPipeline && !f.reviewerAskedForPipeline) return
    const subject: SubjectRef = { type: 'pipeline', project: e.project, id: e.pipelineId }
    this.deps.sink({
      id: randomUUID(), kind: 'pipelineNotFollowedUp', at: this.deps.now(), subject, baseImportance: 'minor',
      facts: { sessionId: e.sessionId, mrIid: e.mrIid, ...f },
    })
  }

  private emit(kind: SignalKind, sessionId: string, at: number, baseImportance: Importance,
    facts: Signal['facts'], untrustedText?: string): void {
    const signal: Signal = { id: randomUUID(), kind, at, subject: { type: 'session', id: sessionId }, baseImportance, facts }
    if (untrustedText !== undefined) signal.untrustedText = untrustedText
    this.deps.sink(signal)
  }
}
