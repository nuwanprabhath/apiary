import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stat } from 'node:fs/promises'
import { BackgroundTaskTally, startedSince, type BackgroundTask, type BackgroundTaskModel, type BackgroundTaskOutput } from '@shared/backgroundTasks'
import { latestAction } from '@shared/pets/actions'
import type { TranscriptPage } from '@shared/types'
import type { TranscriptFindResult } from '@shared/domain/transcript'
import type { SessionStore, StoredSession } from '../store/sessionStore'
import type { forEachMessageFrom } from '../transcript/transcriptLines'
import type { TranscriptReader } from '../transcript/transcriptReader'
import { SubagentModelReader } from './subagentModel'
import { readTaskOutput, type TaskOutputRoots } from './backgroundTaskOutput'

type TranscriptSession = Pick<StoredSession, 'filePath' | 'messageCount'>

export interface TranscriptServiceDeps {
  resolver: {
    requireSession(sessionId: string): TranscriptSession
    findSession(sessionId: string): TranscriptSession | null
  }
  store: Pick<SessionStore, 'setMessageCount'>
  reader: TranscriptReader
  readFrom: typeof forEachMessageFrom
  taskOutputRoots: TaskOutputRoots
}

/** The background tasks of one session, as its file reads up to `offset`. */
interface TaskRecord {
  offset: number
  tally: BackgroundTaskTally
  /** The last read queued for this session, so reads of one session run one after another. */
  queue: Promise<unknown>
}

/** How many sessions `latestActions` answers for at once, and how many messages it reads of each. */
const ACTION_KEYS = 8
const ACTION_TAIL = 12

/**
 * What the sessions' transcripts say, for the windows (the transcript pane, the pets) and for the
 * chat (`ChatService.terminalBusy`): every id goes through `SessionResolver` first (`requireSession`,
 * or `findSession` where an unknown id is nothing to do), so the file read is one the store already
 * knows about, never a path the renderer named.
 */
export class TranscriptService {
  /** Invalidated by a read that fails, and by the file shrinking below the offset already read. */
  private readonly taskRecords = new Map<string, TaskRecord>()

  private readonly subagents = new SubagentModelReader()

  constructor(private readonly deps: TranscriptServiceDeps) {}

  async page(sessionId: string, beforeIndex?: number): Promise<TranscriptPage> {
    return this.read(sessionId, (path) => this.deps.reader.readTranscriptPage(path, { beforeIndex }))
  }

  async after(sessionId: string, afterIndex: number, limit?: boolean): Promise<TranscriptPage> {
    return this.read(sessionId, (path) => this.deps.reader.readTranscriptAfter(path, afterIndex, limit === true))
  }

  async find(sessionId: string, query: string, before: number | null): Promise<TranscriptFindResult> {
    return this.read(sessionId, (path) => this.deps.reader.findInTranscript(path, query, before))
  }

  private async read<T>(sessionId: string, readFile: (path: string) => Promise<T>): Promise<T> {
    const session = this.deps.resolver.requireSession(sessionId)
    // Removing a git worktree takes its `~/.claude/projects/<slug>` directory with it, so the file
    // can vanish under Apiary.
    const gone = (): Error => new Error(
      `This session's transcript file is no longer on disk: ${session.filePath}. ` +
      'It was most likely deleted along with the folder it ran in. ' +
      'Remove the session from the sidebar to stop it being listed.',
    )
    if (!existsSync(session.filePath)) throw gone()
    let page: T
    try {
      page = await readFile(session.filePath)
    } catch (e) {
      // Deleted between the check and the read: a refresh racing the worktree's removal.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw gone()
      throw e
    }
    if (session.messageCount === null) {
      const { messageCount } = await this.deps.reader.indexTranscript(session.filePath)
      this.deps.store.setMessageCount(sessionId, messageCount)
    }
    return page
  }

  /**
   * How many background tasks the session's `claude` has started that have not reported back, read
   * from its file; 0 when the file cannot be read (nothing to report is not an error here). Read
   * from where the last call stopped, since a long session is too big to re-read on every poll.
   * `since` is when that `claude` started: what an earlier one left unfinished is not running.
   */
  async runningBackgroundTasks(sessionId: string, since = 0): Promise<number> {
    const session = this.deps.resolver.findSession(sessionId)
    if (session === null) return 0
    const record = await this.caughtUp(sessionId, session.filePath)
    return startedSince(record.tally.tasks(), since).length
  }

  /** The background tasks counted by `runningBackgroundTasks`, each with what it runs. */
  async backgroundTaskList(sessionId: string): Promise<BackgroundTask[]> {
    const session = this.deps.resolver.findSession(sessionId)
    if (session === null) return []
    return (await this.caughtUp(sessionId, session.filePath)).tally.tasks()
  }

  /** The session's task record, once it has read whatever the file gained since the last read.
   *  Reads of one session queue behind each other, so two callers never read the same bytes twice. */
  private caughtUp(sessionId: string, filePath: string): Promise<TaskRecord> {
    const record = this.taskRecords.get(sessionId) ?? { offset: 0, tally: new BackgroundTaskTally(), queue: Promise.resolve() }
    this.taskRecords.set(sessionId, record)
    const read = record.queue.then(() => this.readTasks(filePath, record)).then(() => record)
    record.queue = read
    return read
  }

  private async readTasks(filePath: string, record: TaskRecord): Promise<void> {
    try {
      if ((await stat(filePath)).size < record.offset) resetTasks(record)
      const { tally } = record
      record.offset = await this.deps.readFrom(filePath, record.offset, (m) => tally.add([m]))
    } catch {
      // An unreadable file counts no tasks; the next read starts it again from the top.
      resetTasks(record)
    }
  }

  /**
   * The end of one background task's output, for the task popup. The file is the one the session's
   * own transcript names for that task, read by `readTaskOutput` only inside Claude Code's task
   * folder for this session; an unknown session or task is "not available", not an error.
   */
  async backgroundTaskOutput(sessionId: string, taskId: string): Promise<BackgroundTaskOutput> {
    const session = this.deps.resolver.findSession(sessionId)
    if (session === null) return { available: false, lines: [] }
    // Incremental, as for the running count: a transcript can run to tens of megabytes and the popup refreshes every 1.5 s.
    const { tally } = await this.caughtUp(sessionId, session.filePath)
    const output = tally.outputFile(taskId)
    if (output === null) return { available: false, lines: [] }
    return readTaskOutput(output.path, sessionId, taskId, output.kind, this.deps.taskOutputRoots)
  }

  /**
   * The model and effort of one background agent, for the task popup: its own transcript's latest
   * entry, else what the call asked for. A shell task, an unknown task or session, or an agent that
   * says nothing yet is all-null, never a guess.
   */
  async backgroundTaskModel(sessionId: string, taskId: string): Promise<BackgroundTaskModel> {
    const none = { model: null, effort: null }
    const session = this.deps.resolver.findSession(sessionId)
    if (session === null) return none
    const { tally } = await this.caughtUp(sessionId, session.filePath)
    const requested = tally.requestedModel(taskId)
    if (requested === null) return none
    // Claude Code keeps a session's agents in a folder named for the session beside its file.
    return this.subagents.read(join(dirname(session.filePath), sessionId), taskId, requested)
  }

  /**
   * What each of these sessions is doing, for the pets: the latest tool and its label, from the
   * end of its transcript (`latestAction` — never commands, output or conversation). Keys that
   * are not a known session (a new session's pty) are skipped; the paths are Apiary's own.
   */
  async latestActions(keys: string[]): Promise<{ key: string; action: string }[]> {
    const out: { key: string; action: string }[] = []
    for (const key of keys.slice(0, ACTION_KEYS)) {
      try {
        const session = this.deps.resolver.requireSession(key)
        const page = await this.deps.reader.readTranscriptPage(session.filePath, { limit: ACTION_TAIL })
        const action = latestAction(page.messages)
        if (action !== null) out.push({ key, action })
      // eslint-disable-next-line apiary/no-silent-catch -- not a session, or not readable: nothing to say about it
      } catch { /* skipped */ }
    }
    return out
  }
}

function resetTasks(record: TaskRecord): void {
  record.offset = 0
  record.tally = new BackgroundTaskTally()
}
