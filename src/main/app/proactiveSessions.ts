import type { ChatState } from '@shared/domain/chat'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { Signal, SubjectRef } from '@shared/domain/proactive'
import { SessionsWatcher } from '../proactive/watchers/sessions'

const TOOL_INPUT_MAX = 2_000
const RECENT_MESSAGES = 12

interface Run { startedAt: number; lastOutputAt: number; seq: number }

const assistantTextOf = (m: TranscriptMessage): string => m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n')
const toolInputsOf = (m: TranscriptMessage): string[] =>
  m.blocks.flatMap((b) => (b.type === 'tool_use' ? [JSON.stringify(b.input).slice(0, TOOL_INPUT_MAX)] : []))

/**
 * What the chat sessions do, as the `SessionsWatcher` hears it: a turn that ended (with the words it ended on),
 * a session that exited mid-turn, and a turn that has gone quiet. Only chat-mode sessions report here.
 */
export class SessionFeed {
  private readonly runs = new Map<string, Run>()

  constructor(private readonly d: { watcher: Pick<SessionsWatcher, 'onTurnEnded' | 'onDied' | 'onTurnRunning'>; now: () => number }) {}

  hear(state: ChatState): void {
    const id = state.sessionId
    const now = this.d.now()
    const run = this.runs.get(id)
    if (state.turnStartedAt !== null) {
      if (state.status === 'exited') {
        this.runs.delete(id)
        this.d.watcher.onDied({ sessionId: id, at: now, midTurn: true })
      } else if (run === undefined || run.startedAt !== state.turnStartedAt) {
        this.runs.set(id, { startedAt: state.turnStartedAt, lastOutputAt: now, seq: state.seq })
      } else if (state.seq !== run.seq) {
        run.lastOutputAt = now
        run.seq = state.seq
      }
      return
    }
    if (run === undefined) return
    this.runs.delete(id)
    if (state.status === 'exited') { this.d.watcher.onDied({ sessionId: id, at: now, midTurn: true }); return }
    const recent = state.live.filter((m) => m.role === 'assistant' && !m.isSidechain).slice(-RECENT_MESSAGES)
    const last = recent.at(-1)
    this.d.watcher.onTurnEnded({
      sessionId: id, at: now, text: last === undefined ? '' : assistantTextOf(last), toolInputs: recent.flatMap(toolInputsOf), durationMs: now - run.startedAt,
    })
  }

  /** Asks the watcher about every turn still running; it decides which have gone quiet. */
  check(): void {
    const now = this.d.now()
    for (const [sessionId, run] of this.runs) {
      this.d.watcher.onTurnRunning({ sessionId, startedAt: run.startedAt, lastOutputAt: run.lastOutputAt, now, usualMs: null })
    }
  }
}

const STALL_CHECK_MS = 60_000

/** What chat sessions do, as signals for the engine, with the timer that notices a turn gone quiet; nothing runs before `start`. */
export function sessionSignals(d: {
  sink: (signal: Signal) => void
  now: () => number
  watch: (subject: SubjectRef) => void
  timers: { setTimer: (fn: () => void, ms: number) => unknown; clearTimer: (t: unknown) => void }
}): { hear(state: ChatState): void; start(): void; stop(): void } {
  const feed = new SessionFeed({
    now: d.now,
    watcher: new SessionsWatcher({
      sink: d.sink, now: d.now,
      watchPipeline: (_sessionId, ref) => { if (ref.project !== null) d.watch({ type: 'pipeline', project: ref.project, id: ref.id }) },
      mrFollowUp: () => Promise.reject(new Error('Merge-request follow-up is not read yet')),
    }),
  })
  let timer: unknown = null
  const arm = (): void => { timer = d.timers.setTimer(() => { feed.check(); arm() }, STALL_CHECK_MS) }
  return {
    hear: (state) => { feed.hear(state) },
    start: () => { if (timer === null) arm() },
    stop: () => { if (timer !== null) d.timers.clearTimer(timer); timer = null },
  }
}
