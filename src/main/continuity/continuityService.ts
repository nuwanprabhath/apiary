import { errorMessage } from '@shared/errors'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { readWorkLog, takeRestartReason, workLogStore, writeRestartReason } from './continuityFiles'
import {
  classifyChat, classifyResident, classifyTerminal, decideStart, onePerSession,
  type InterruptedEntry, type ResidentReading, type StartDecision, type StoppedJob, type WorkLog,
} from './interruptedWork'
import { resumeNote } from './resumeNote'
import type { BackgroundTask } from '@shared/backgroundTasks'
import type { ChatState } from '@shared/domain/chat'
import type { ProviderId } from '@shared/domain/ids'

export const SNAPSHOT_INTERVAL_MS = 10_000
export const RESUME_STAGGER_MS = 3_000
/** An unchanged log is stamped again this often, so `takenAt` shows it still held when a run ends without quitting. */
export const LOG_REFRESH_MS = 5 * 60_000

export interface ContinuityDeps {
  files: { workLog: string; restartReason: string }
  currentVersion: string
  /** Live ptys (`PtyManager`): their ids, screens and last output. */
  pty: {
    ids: () => Iterable<string>
    has: (id: string) => boolean
    screen: (id: string) => string
    lastOutputAt: (id: string) => number
    /** Whose program it runs; Claude for every pty when left out. */
    providerOf?: (id: string) => ProviderId | null
  }
  /**
   * The session a pty's claude is on, as last known (the session tracker); null when claude has not
   * said. A session started from "+" keeps its `new:` pty id, and `/clear` or `/resume` move any pty on.
   */
  sessionOf: (ptyId: string) => string | null
  /** Whether an id is a session in the store (a shell is not, nor a session claude has not written yet). */
  isSession: (id: string) => boolean
  /** Whether a logged session is still in the store and its folder on disk; a resident always is. */
  stillThere: (entry: InterruptedEntry) => boolean
  backgroundTasks: (sessionId: string) => Promise<BackgroundTask[]>
  /** A session's scheduled jobs that can still fire (`KnowledgeService`): `read` may read its transcript, `lastKnown` never does. */
  scheduledJobs: {
    read: (sessionId: string, now: number) => Promise<readonly StoppedJob[]>
    lastKnown: (sessionId: string, now: number) => readonly StoppedJob[]
  }
  chats: () => Array<Pick<ChatState, 'sessionId' | 'status' | 'permissions' | 'backgroundTasks'>>
  residents: () => ResidentReading[]
  settings: () => { resumeInterrupted: boolean; resumeAfterCrash: boolean }
  resume: {
    terminal: (sessionId: string, note: string) => Promise<void>
    chat: (sessionId: string, note: string) => Promise<void>
    resident: (residentId: string, text: string, label: string) => void
  }
  now?: () => number
  timers?: {
    setInterval: (fn: () => void, ms: number) => unknown
    clearInterval: (handle: unknown) => void
    sleep: (ms: number) => Promise<void>
  }
}

const realTimers: NonNullable<ContinuityDeps['timers']> = {
  setInterval: (fn, ms) => setInterval(fn, ms).unref(),
  clearInterval: (handle) => { clearInterval(handle as NodeJS.Timeout) },
  sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref() }),
}

/**
 * Keeps `interrupted-work.json` (the sessions mid-work, waiting on the person or holding scheduled jobs), marks an update
 * restart, and at start resumes what the last run left mid-work, with a note saying what stopped.
 */
export class ContinuityService {
  private readonly now: () => number
  private readonly timers: NonNullable<ContinuityDeps['timers']>
  private readonly store
  private timer: unknown = null
  /** The last content written, so an unchanged log is not written again. Invalidated by each write. */
  private lastWritten: { content: string; at: number } | null = null
  private taking: Promise<void> | null = null
  /** Set by `lastSnapshot`: a take still running then writes nothing. */
  private closed = false

  constructor(private readonly deps: ContinuityDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.timers = deps.timers ?? realTimers
    this.store = workLogStore(deps.files.workLog)
  }

  /** Called before an update quits Apiary: the next start reads it as the cause. */
  markUpdateRestart(from: string, to: string): void {
    try {
      writeRestartReason(this.deps.files.restartReason, { reason: 'update', from, to, at: this.now() })
    } catch (e) {
      log.warn('continuity', 'could not write the restart reason', { error: errorMessage(e) })
    }
  }

  private async collect(jobsOf: (sessionId: string) => Promise<readonly StoppedJob[]>): Promise<InterruptedEntry[]> {
    const { pty, sessionOf, isSession, backgroundTasks } = this.deps
    const at = this.now()
    const live = [...pty.ids()].map((ptyId) => ({ ptyId, id: sessionOf(ptyId) ?? ptyId })).filter(({ id }) => isSession(id))
    const terminals = await Promise.all(live.map(({ ptyId, id }) => classifyTerminal({
      id, screen: pty.screen(ptyId), lastOutputAt: pty.lastOutputAt(ptyId), now: at, alive: pty.has(ptyId), provider: pty.providerOf?.(ptyId) ?? 'claude',
      tasks: () => backgroundTasks(id), jobs: () => jobsOf(id),
    })))
    const chats = await Promise.all(this.deps.chats().map(async (chat) => classifyChat(chat, await jobsOf(chat.sessionId))))
    const residents = this.deps.residents().map(classifyResident)
    const logged = (e: InterruptedEntry | null): e is InterruptedEntry => e !== null
    return [...onePerSession(terminals.filter(logged)), ...[...chats, ...residents].filter(logged)]
  }

  private async readJobs(sessionId: string): Promise<readonly StoppedJob[]> {
    const { scheduledJobs } = this.deps
    return await ignoreErrorsAsync(
      () => scheduledJobs.read(sessionId, this.now()), 'a new session has no transcript yet; the next take reads again',
    ) ?? scheduledJobs.lastKnown(sessionId, this.now())
  }

  /** Takes the log now and writes it when its content changed, or was last stamped `LOG_REFRESH_MS` ago. */
  snapshotNow(): Promise<void> {
    const run = (this.taking ?? Promise.resolve()).then(async () => {
      const entries = await this.collect((id) => this.readJobs(id))
      if (this.closed) return
      const content = JSON.stringify(entries)
      const last = this.lastWritten
      if (last?.content === content && (entries.length === 0 || this.now() - last.at < LOG_REFRESH_MS)) return
      this.write(entries, content)
    })
    this.taking = ignoreErrorsAsync(() => run, 'the caller of this run hears its failure; the next run only waits for it to end').then(() => undefined)
    return run
  }

  /**
   * The take at quit: stops the timer, waits for no take still running, reads no transcript for jobs
   * (their last known answer stands), and always writes, so `takenAt` is when Apiary stopped.
   */
  async lastSnapshot(): Promise<void> {
    this.stop()
    this.closed = true
    const { scheduledJobs } = this.deps
    const entries = await this.collect((id) => Promise.resolve(scheduledJobs.lastKnown(id, this.now())))
    this.write(entries, JSON.stringify(entries))
  }

  private write(entries: InterruptedEntry[], content: string): void {
    const at = this.now()
    const workLog: WorkLog = { takenAt: at, entries }
    this.store.save({ log: workLog })
    this.lastWritten = { content, at }
  }

  startTimer(): void {
    if (this.timer !== null) return
    this.timer = this.timers.setInterval(() => {
      fireAndForget(this.snapshotNow(), 'continuity')
    }, SNAPSHOT_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer !== null) this.timers.clearInterval(this.timer)
    this.timer = null
  }

  /**
   * At start: reads the last run's log and why it ended, decides, logs that with counts only,
   * then starts the timer and resumes each entry 3 s apart. Resolves once every resume was tried.
   */
  async resumeInterrupted(opts: { crashed: boolean }): Promise<StartDecision> {
    const previous = readWorkLog(this.deps.files.workLog)
    const reason = takeRestartReason(this.deps.files.restartReason)
    const now = this.now()
    const decision = decideStart({
      log: previous, reason, crashed: opts.crashed, now, settings: this.deps.settings(), stillThere: this.deps.stillThere,
    })
    log.info('continuity', 'start decision', {
      cause: decision.cause, resumeOn: decision.resumeOn, kept: decision.kept, dropped: decision.dropped, ...decision.counts,
      ids: decision.resume.map((e) => e.id),
    })
    this.startTimer()
    if (decision.resume.length === 0 || decision.cause === 'quit') return decision
    // The reason is written just before Apiary stops, and the log as it stops: the later is nearer.
    const stoppedAt = Math.max(previous?.takenAt ?? 0, decision.cause === 'update' ? reason?.at ?? 0 : 0)
    const ctx = { cause: decision.cause, at: now, stoppedAt, from: reason?.from ?? null, to: reason?.to ?? this.deps.currentVersion }
    for (const [i, entry] of decision.resume.entries()) {
      if (i > 0) await this.timers.sleep(RESUME_STAGGER_MS)
      await this.resumeOne(entry, resumeNote(ctx, entry), decision.cause === 'update' ? 'Apiary update' : 'Apiary restart')
    }
    return decision
  }

  private async resumeOne(entry: InterruptedEntry, note: string, label: string): Promise<void> {
    try {
      if (entry.kind === 'terminal') await this.deps.resume.terminal(entry.id, note)
      else if (entry.kind === 'chat') await this.deps.resume.chat(entry.id, note)
      else this.deps.resume.resident(entry.residentId ?? entry.id, note, label)
      log.info('continuity', 'resumed a session', { id: entry.id, kind: entry.kind })
    } catch (e) {
      log.warn('continuity', 'could not resume a session', { id: entry.id, kind: entry.kind, error: errorMessage(e) })
    }
  }
}
