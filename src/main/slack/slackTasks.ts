import { isRecord } from '@shared/guards'

export interface QuietSession { sessionId: string; opening: string }

export interface SlackTask {
  /** The task's id: the ts of the top-level message that started it. */
  thread: string
  text: string
  startedAt: number
  state: 'open' | 'done'
  /** Session ids (as stringList) being watched for it. */
  sessions: string[]
  /** Resident ids working for it. */
  residents: string[]
  /** Sessions whose permission prompts are answered "allow" without asking, until it is done. */
  autoAllow: string[]
  /** Opening words of a session's answers Regent asked not to hear (`watch_session` quietWhen), lower case. */
  quiet: QuietSession[]
  /** The ts of the newest reply read in its thread. */
  lastReplyTs: string | null
  /** The owner's messages in it that show `eyes` and wait for their answer (the task's own ts for the top-level one). */
  receipts: string[]
}

const DAY = 24 * 60 * 60 * 1000
const DONE_KEPT_MS = 7 * DAY
const DONE_KEPT_MAX = 200

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const quietList = (v: unknown): QuietSession[] => (Array.isArray(v) ? v : []).flatMap((x: unknown) =>
  (isRecord(x) && typeof x.sessionId === 'string' && typeof x.opening === 'string' && x.opening !== '' ? [{ sessionId: x.sessionId, opening: x.opening }] : []))

/** One saved task, or null when it is damaged. */
export function parseTask(raw: unknown): SlackTask | null {
  if (!isRecord(raw) || typeof raw.thread !== 'string' || raw.thread === '' || typeof raw.text !== 'string') return null
  if (typeof raw.startedAt !== 'number' || !Number.isFinite(raw.startedAt)) return null
  if (raw.state !== 'open' && raw.state !== 'done') return null
  return {
    thread: raw.thread, text: raw.text, startedAt: raw.startedAt, state: raw.state,
    sessions: stringList(raw.sessions), residents: stringList(raw.residents), autoAllow: stringList(raw.autoAllow),
    quiet: quietList(raw.quiet),
    lastReplyTs: typeof raw.lastReplyTs === 'string' ? raw.lastReplyTs : null,
    receipts: stringList(raw.receipts),
  }
}

const add = (list: string[], id: string): string[] => (list.includes(id) ? list : [...list, id])

/** Every change is handed to `persist` at once. */
export class SlackTasks {
  private readonly tasks = new Map<string, SlackTask>()
  private readonly listeners = new Set<() => void>()
  /** The thread each resident was last asked in, by resident id. In memory: a restart ends its turn too. */
  private readonly askedIn = new Map<string, string>()

  constructor(initial: SlackTask[], private readonly persist: (tasks: SlackTask[]) => void, private readonly now: () => number = Date.now) {
    for (const t of initial) this.tasks.set(t.thread, t)
  }

  /** Idempotent: an open or done task is returned (a done one reopened). */
  open(thread: string, text: string): SlackTask {
    const found = this.tasks.get(thread)
    if (found === undefined) {
      const task: SlackTask = { thread, text, startedAt: this.now(), state: 'open', sessions: [], residents: [], autoAllow: [], quiet: [], lastReplyTs: null, receipts: [] }
      this.tasks.set(thread, task)
      this.changed()
      return task
    }
    if (found.state === 'done') { found.state = 'open'; this.changed() }
    return found
  }

  get(thread: string): SlackTask | null { return this.tasks.get(thread) ?? null }

  /** Open first, then done, newest first; done tasks are kept 7 days, at most 200. */
  list(): SlackTask[] {
    const cutoff = this.now() - DONE_KEPT_MS
    const all = [...this.tasks.values()].sort((a, b) => b.startedAt - a.startedAt)
    const open = all.filter((t) => t.state === 'open')
    const done = all.filter((t) => t.state === 'done' && t.startedAt >= cutoff).slice(0, DONE_KEPT_MAX)
    return [...open, ...done]
  }

  addSession(thread: string, sessionId: string): void { this.edit(thread, (t) => { t.sessions = add(t.sessions, sessionId) }) }
  removeSession(thread: string, sessionId: string): void {
    this.edit(thread, (t) => {
      t.sessions = t.sessions.filter((s) => s !== sessionId)
      t.autoAllow = t.autoAllow.filter((s) => s !== sessionId)
      t.quiet = t.quiet.filter((q) => q.sessionId !== sessionId)
    })
  }
  /** The session goes on under a new id: it stays on the task with its quiet words, and asks about permissions again. */
  moveSession(thread: string, from: string, to: string): void {
    const opening = this.quietOf(from)
    this.removeSession(thread, from)
    this.addSession(thread, to)
    this.setQuiet(to, opening)
  }
  /** Sets (or, with null, clears) the session's quiet words on every open task that has it. */
  setQuiet(sessionId: string, opening: string | null): void {
    for (const task of this.list().filter((t) => t.state === 'open' && t.sessions.includes(sessionId))) {
      this.edit(task.thread, (t) => {
        const others = t.quiet.filter((q) => q.sessionId !== sessionId)
        t.quiet = opening === null ? others : [...others, { sessionId, opening }]
      })
    }
  }
  quietOf(sessionId: string): string | null {
    for (const t of this.list()) {
      const found = t.state === 'open' ? t.quiet.find((q) => q.sessionId === sessionId) : undefined
      if (found !== undefined) return found.opening
    }
    return null
  }
  addResident(thread: string, residentId: string): void { this.edit(thread, (t) => { t.residents = add(t.residents, residentId) }) }
  setAutoAllow(thread: string, sessionId: string): void { this.edit(thread, (t) => { t.autoAllow = add(t.autoAllow, sessionId) }) }
  setLastReply(thread: string, ts: string): void { this.edit(thread, (t) => { t.lastReplyTs = ts }) }
  addReceipt(thread: string, ts: string): void { this.edit(thread, (t) => { t.receipts = add(t.receipts, ts) }) }

  /** Removes and returns the thread's waiting receipts: all of them, or only `ts`. */
  takeReceipts(thread: string, ts: string | null = null): string[] {
    const waiting = this.tasks.get(thread)?.receipts ?? []
    const taken = ts === null ? waiting : waiting.filter((r) => r === ts)
    if (taken.length > 0) this.edit(thread, (t) => { t.receipts = t.receipts.filter((r) => !taken.includes(r)) })
    return taken
  }

  taskOfSession(sessionId: string): SlackTask | null {
    return this.list().find((t) => t.state === 'open' && t.sessions.includes(sessionId)) ?? null
  }

  /** The resident was given a message of `thread`: what it does and asks from now on is for that task. */
  workingIn(residentId: string, thread: string): void { this.askedIn.set(residentId, thread) }

  /** The open task `residentId` works for: the one it was last asked in, else the newest. */
  taskOfResident(residentId: string): SlackTask | null {
    const its = this.list().filter((t) => t.state === 'open' && t.residents.includes(residentId))
    return its.find((t) => t.thread === this.askedIn.get(residentId)) ?? its[0] ?? null
  }

  /** Done; sessions, residents, autoAllow and quiet words cleared. */
  finish(thread: string): void {
    this.edit(thread, (t) => { t.state = 'done'; t.sessions = []; t.residents = []; t.autoAllow = []; t.quiet = [] })
  }

  /** Forgets every task and the message text it holds; the connection itself (token, channel, owner) is not here. */
  clearMessages(): number {
    const removed = this.tasks.size
    this.tasks.clear()
    this.changed()
    return removed
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private edit(thread: string, change: (task: SlackTask) => void): void {
    const task = this.tasks.get(thread)
    if (task === undefined) return
    change(task)
    this.changed()
  }

  private changed(): void {
    this.persist(this.list())
    for (const l of this.listeners) l()
  }
}
