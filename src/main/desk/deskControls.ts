import type { SessionId } from '@shared/domain/ids'
import { agentTime } from '@shared/time'
import type { DeskControls } from '../residents/mcp/deskControl'
import type { DeskParts } from './deskPiece'
import { ANT_OFFER } from './signIns'

const TASK_TEXT_SHOWN = 80
const ANT_OFFER_EVERY_MS = 60 * 60_000

/** What the adapters tell the desk piece, which owns the listeners. */
export interface DeskControlHooks {
  /** `post` or `finish` wrote to the task's thread. */
  posted(task: string): void
  /** A start for a task began / ended; the new session is on the task when `ended` runs. */
  startBegan(): void
  startEnded(): void
  /** Regent started (`on`) or stopped watching a session that has no Slack task. */
  watchedAlone(sessionId: SessionId, on: boolean): void
  /** The opening words that keep a session's turn ends from Regent, or null for none. */
  quietWhen(sessionId: SessionId, prefix: string | null): void
}

/** The tools' view of the session driver and Slack: what `ResidentService.setDesk` is handed. */
export function createDeskControls({ bridge, driver, record, reading }: Pick<DeskParts, 'bridge' | 'driver' | 'record' | 'reading'>, hooks: DeskControlHooks): DeskControls {
  const tasks = bridge.tasks
  /** When each task's thread last got the ant offer; in memory, so a restart may offer again. */
  const antOffered = new Map<string, number>()

  const openTask = (task: string): void => {
    if (tasks.get(task)?.state !== 'open') throw new Error('That Slack task is unknown or already finished.')
  }

  /** Starts a session for `task` (or none) and puts it on the task before its held-back events go out. */
  const startFor = async <T>(task: string | null, start: () => Promise<T>, idOf: (started: T) => SessionId): Promise<T> => {
    if (task === null) return start()
    openTask(task)
    hooks.startBegan()
    try {
      const started = await start()
      tasks.addSession(task, idOf(started))
      return started
    } finally {
      hooks.startEnded()
    }
  }

  /** How a watched session reports back: for its task, or on its own with the words it leaves out. */
  const watchedFor = (id: SessionId): string => {
    const task = tasks.taskOfSession(id)
    if (task !== null) return ` · task ${task.thread}`
    if (!record.watches.has(id)) return ''
    const opening = record.watches.openingOf(id)
    return ` · watched with no task${opening === null ? '' : `, not told of answers starting "${opening}"`}`
  }

  return {
    drive: {
      folders: () => driver.folders(),
      send: async (sessionId, text, task) => {
        if (task !== null) { openTask(task); driver.watch(sessionId); tasks.addSession(task, sessionId) }
        return driver.send(sessionId, text)
      },
      sendToFork: (sessionId, text, task) => startFor(task, () => driver.sendToFork(sessionId, text), (id) => id),
      isWatched: (sessionId) => driver.watched().includes(sessionId),
      start: async (folderId, text, worktree, task, title = null, provider) => {
        const opts = { ...(title === null ? {} : { title }), ...(provider === undefined ? {} : { provider }) }
        const started = await startFor(task, () => driver.startSession(folderId, text, worktree ?? undefined, Object.keys(opts).length === 0 ? undefined : opts), (s) => s.sessionId)
        return { sessionId: started.sessionId, folderName: started.folder.name }
      },
      interrupt: (sessionId) => { driver.interrupt(sessionId) },
      answerPrompt: (sessionId, answer) => driver.answerPrompt(sessionId, answer),
      watch: (sessionId, task, quietWhen = null) => {
        if (task !== null) openTask(task)
        driver.watch(sessionId)
        if (task !== null) tasks.addSession(task, sessionId)
        else hooks.watchedAlone(sessionId, true)
        hooks.quietWhen(sessionId, quietWhen)
      },
      unwatch: (sessionId) => {
        driver.unwatch(sessionId)
        hooks.watchedAlone(sessionId, false)
        hooks.quietWhen(sessionId, null)
        const task = tasks.taskOfSession(sessionId)
        if (task !== null) tasks.removeSession(task.thread, sessionId)
      },
      waitingOn: (sessionId) => driver.waitingOn(sessionId),
      watching: () => driver.watched().filter((id) => reading.may(id)).map((id: SessionId) => {
        const s = driver.stateOf(id)
        return `${s.title} (id: ${id}) · ${s.status}${s.since === null ? '' : ` since ${agentTime(s.since)}`}${watchedFor(id)}`
      }),
      unreceived: () => record.messages.unreceived(),
    },
    slack: {
      post: async (task, text) => {
        openTask(task)
        await bridge.post(task, text)
        hooks.posted(task)
      },
      newThread: async (text, residentId) => {
        const ts = await bridge.post(null, text)
        tasks.open(ts, text)
        tasks.addResident(ts, residentId)
        return ts
      },
      offerAntLogin: async (task) => {
        openTask(task)
        if (Date.now() - (antOffered.get(task) ?? -Infinity) < ANT_OFFER_EVERY_MS) return false
        await bridge.post(task, ANT_OFFER, { answers: false, plain: true })
        antOffered.set(task, Date.now())
        hooks.posted(task)
        return true
      },
      finish: async (task, summary) => {
        const t = tasks.get(task)
        openTask(task)
        await bridge.post(task, summary)
        hooks.posted(task)
        for (const id of (t?.sessions ?? []) as SessionId[]) {
          driver.unwatch(id)
          hooks.watchedAlone(id, false)
        }
        await bridge.finish(task)
      },
      openTasks: () => tasks.list().filter((t) => t.state === 'open').map((t) => {
        const shown = t.sessions.filter((id) => reading.may(id))
        return `${t.thread} · ${t.text.slice(0, TASK_TEXT_SHOWN)} · sessions: ${shown.length === 0 ? 'none' : shown.join(', ')}`
      }),
      addResident: (task, residentId) => { tasks.addResident(task, residentId) },
      servesOpenTask: (residentId) => tasks.taskOfResident(residentId) !== null,
      servesTask: (task, residentId) => { const t = tasks.get(task); return t?.state === 'open' && t.residents.includes(residentId) },
      servesSession: (sessionId, residentId) => tasks.taskOfSession(sessionId)?.residents.includes(residentId) === true,
    },
  }
}
