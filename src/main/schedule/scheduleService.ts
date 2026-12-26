import { randomUUID } from 'node:crypto'
import { errorMessage } from '@shared/errors'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import type { ProviderCapabilities } from '@shared/domain/provider'
import {
  SCHEDULE_MAX_AHEAD_MS, SCHEDULE_TEXT_MAX, anHourFromNow,
  type ScheduleDefault, type ScheduledMessage, type ScheduleNotice, type ScheduleRequest, type SchedulesState,
} from '@shared/domain/schedule'
import { PROVIDERS } from '@shared/providers'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { AFTER_RESET_MS } from './limitReset'
import type { OsScheduler } from './osScheduler'
import { STALE_RUNNING_MS, type JobLaunch, type JobResult } from './scheduledJobs'
import type { ScheduleFile } from './scheduleStore'

/** A schedule that came due this long ago with nothing to send it is shown as missed, never sent on its own. */
export const MISSED_AFTER_MS = 12 * 60 * 60_000
/** The longest one timer waits; re-armed then, so a clock change or a sleep cannot stretch it. */
export const MAX_TIMER_MS = 5 * 60_000
/** How soon to look again while the OS job is sending a schedule. */
const IN_FLIGHT_RECHECK_MS = 30_000
/** How soon to try again a message its terminal could not take. */
export const NOT_NOW_RETRY_MS = 30_000
const CUT_OFF = 'Apiary stopped while sending this, so it may or may not have gone. Check the session before you send it again.'

/** From `deliver`: nothing was sent, and the same message can be tried again later. */
export class NotNowError extends Error {}

export interface ScheduleServiceDeps {
  store: { load(): ScheduleFile; save(file: ScheduleFile): void }
  os: OsScheduler
  jobs: {
    write(id: string, launch: JobLaunch): void
    remove(id: string): void
    result(id: string): JobResult | null
    runningSince(id: string): number | null
    logTail(id: string): string
  }
  /** The session's folder, account and provider, from main's own store (throws for an unknown session). */
  session: (sessionId: SessionId) => { cwd: string; account: string; provider?: ProviderId }
  /** `ProviderRegistry.capabilities`. */
  capabilities: (provider: ProviderId) => ProviderCapabilities
  /** What the OS job runs `claude` with, under the account: its environment comes from `AccountService.launchEnv`. */
  launch: (account: string) => Pick<JobLaunch, 'claudeBin' | 'shell' | 'env' | 'model'>
  /** Sends into the session's live chat or terminal, or starts its chat headlessly and sends. `NotNowError` keeps the message for another try. */
  deliver: (sessionId: SessionId, text: string) => Promise<void>
  /** When the session's limit resets, from the usage meter or the transcript; null when nothing says. */
  limitResetsAt: (sessionId: SessionId) => { at: number; source: 'usage' | 'transcript' } | null
  onChanged: (state: SchedulesState) => void
  now?: () => number
}

/**
 * Scheduled messages (`main/schedule/`): one record per message in `scheduled-messages.json`, and
 * two ways it goes out, whichever comes first. With Apiary running, a timer here delivers it
 * through the session's live process (`deliver`). With Apiary closed, the OS job registered when it
 * was saved (at quit for an auto continue on a Mac) runs `bin/apiary-scheduled`, which sends with `claude -p` and leaves a `.done` that the
 * next start turns into a notice. The timer removes the OS job before it delivers, and the script
 * sends nothing while Apiary's pid is alive, so a message goes once.
 */
export class ScheduleService {
  private file: ScheduleFile
  private osJobs = false
  private osAvailable: Promise<boolean> | null = null
  /** False until `start()`: nothing goes out before what the OS jobs sent has been read. */
  private started = false
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Schedules being sent now, so a timer and "Send now" cannot send one twice. */
  private readonly firing = new Set<string>()
  /** Of those, the ones on their way out; on disk each is a notice, so a crash shows it and never sends it again. */
  private readonly sending = new Set<string>()
  /** When a message that could not go now is tried again, by id. */
  private readonly retryAt = new Map<string, number>()
  private disposed = false

  constructor(private readonly deps: ScheduleServiceDeps) {
    // Read here, not in `start()`: a schedule set before then would be saved over the whole file.
    this.file = deps.store.load()
  }

  private now(): number { return (this.deps.now ?? Date.now)() }

  /** Turns what the OS jobs sent into notices, marks the long-overdue as missed, and arms the timer. */
  async start(): Promise<void> {
    this.osJobs = await this.osReady()
    this.started = true
    this.reconcile()
    this.arm()
  }

  private osReady(): Promise<boolean> {
    this.osAvailable ??= this.deps.os.available()
    return this.osAvailable
  }

  /** After the machine wakes: what came due while it slept goes now. */
  resume(): void {
    this.reconcile()
    this.arm()
  }

  dispose(): void {
    this.disposed = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  state(sessionId: SessionId | null = null): SchedulesState {
    const mine = <T extends { sessionId: string }>(xs: T[]): T[] => (sessionId === null ? xs : xs.filter((x) => x.sessionId === sessionId))
    // One going out is no longer waiting; one being tried again stays in view.
    const waiting = this.file.messages.filter((m) => !this.sending.has(m.id) || this.retryAt.has(m.id))
      .map((m) => (this.retryAt.has(m.id) && m.at <= this.now() ? { ...m, waitingFor: 'answer' as const } : m))
    return {
      messages: mine(waiting).sort((a, b) => a.at - b.at),
      notices: mine(this.file.notices),
      osJobs: this.osJobs,
    }
  }

  /** Creates a schedule, or replaces the one `request.id` names; its OS job is registered anew. */
  async set(request: ScheduleRequest, options: { auto?: boolean } = {}): Promise<ScheduledMessage> {
    const text = request.text.trim()
    if (text === '') throw new Error('Type the message to send')
    if (text.length > SCHEDULE_TEXT_MAX) throw new Error(`A scheduled message is at most ${String(SCHEDULE_TEXT_MAX)} characters`)
    const now = this.now()
    if (request.at <= now) throw new Error('Pick a time in the future')
    if (request.at > now + SCHEDULE_MAX_AHEAD_MS) throw new Error('Pick a time within 30 days')
    if (request.id !== null && (this.sending.has(request.id) || !this.file.messages.some((m) => m.id === request.id))) throw new Error('That schedule is gone')
    const { cwd, account, provider = 'claude' } = this.deps.session(request.sessionId)
    const { schedule } = this.deps.capabilities(provider).sessions
    if (schedule === 'never') throw new Error(`${PROVIDERS[provider].text.label} takes no scheduled messages`)
    if (request.id !== null) await this.dropJob(request.id)
    const message: ScheduledMessage = { id: request.id ?? randomUUID(), sessionId: request.sessionId, text, at: request.at, createdAt: now, account, ...(options.auto === true ? { auto: true as const } : {}) }
    this.file = { ...this.file, messages: [...this.file.messages.filter((m) => m.id !== message.id), message] }
    this.retryAt.delete(message.id)
    this.save()
    // A provider sent only while Apiary is open gets no OS job: nothing could run it closed.
    if (schedule === 'always' && !this.waitsForQuit(message)) await this.registerJob(message, cwd)
    this.arm()
    this.changed()
    return message
  }

  /**
   * macOS shows a "can run in the background" notification for every job added, so one limit hit in
   * several sessions gave as many. A job is only needed once Apiary is closed, and an auto continue
   * is Apiary's own idea, so on a Mac its job is added at quit (`registerForQuit`). After a crash
   * there is none: the next start sends it, if it is under `MISSED_AFTER_MS` late.
   */
  private waitsForQuit(message: ScheduledMessage): boolean {
    return message.auto === true && this.deps.os.kind === 'launchd'
  }

  /** Quit: adds the OS jobs that waited for it, so what is pending is sent with Apiary closed. */
  async registerForQuit(): Promise<void> {
    const waiting = this.file.messages.filter((m) => m.missed !== true && m.at > this.now() && this.waitsForQuit(m) && !this.sending.has(m.id))
    await Promise.all(waiting.map(async (message) => {
      try {
        await this.registerJob(message, this.deps.session(message.sessionId).cwd)
      } catch (error) {
        log.warn('schedule', 'could not register the OS job at quit', { id: message.id, error: errorMessage(error) })
      }
    }))
  }

  autoFor(sessionId: SessionId): ScheduledMessage | undefined {
    return this.file.messages.find((m) => m.auto === true && m.sessionId === sessionId && m.missed !== true && !this.sending.has(m.id))
  }

  autoSessions(): SessionId[] {
    return this.file.messages.filter((m) => m.auto === true).map((m) => m.sessionId)
  }

  /** Arms the session's one auto continue at `at`, replacing the one it had; null for a provider that reports no limit reset. */
  async setAuto(sessionId: SessionId, text: string, at: number): Promise<ScheduledMessage | null> {
    if (!this.deps.capabilities(this.deps.session(sessionId).provider ?? 'claude').accounts.limitReset) return null
    const existing = this.autoFor(sessionId)
    if (existing?.at === at) return existing
    return this.set({ id: existing?.id ?? null, sessionId, text, at }, { auto: true })
  }

  async cancelAuto(sessionId: SessionId): Promise<void> {
    for (const message of this.file.messages.filter((m) => m.auto === true && m.sessionId === sessionId)) await this.cancel(message.id)
  }

  async cancel(id: string): Promise<void> {
    const had = this.file.messages.some((m) => m.id === id) || this.file.notices.some((n) => n.id === id)
    if (!had) return
    await this.dropJob(id)
    this.retryAt.delete(id)
    this.file = { messages: this.file.messages.filter((m) => m.id !== id), notices: this.file.notices.filter((n) => n.id !== id) }
    this.save()
    this.arm()
    this.changed()
  }

  async sendNow(id: string): Promise<void> {
    const message = this.file.messages.find((m) => m.id === id)
    if (message === undefined) throw new Error('That schedule is gone')
    const refused = await this.fire(message)
    if (refused !== null) throw refused
  }

  /** The time the popup suggests: 5 minutes after the limit resets when that is known and ahead, else an hour from now. */
  defaultFor(sessionId: SessionId): ScheduleDefault {
    const now = this.now()
    const reset = this.deps.limitResetsAt(sessionId)
    if (reset !== null && reset.at > now - AFTER_RESET_MS) return { at: Math.max(reset.at + AFTER_RESET_MS, now + 60_000), source: reset.source, resetsAt: reset.at }
    return { at: anHourFromNow(now), source: 'hour', resetsAt: null }
  }

  private reconcile(): void {
    const now = this.now()
    let touched = false
    for (const message of this.file.messages) {
      const result = this.deps.jobs.result(message.id)
      if (result !== null) {
        this.toNotice(message, result)
        touched = true
      } else if (message.missed !== true && message.at < now - MISSED_AFTER_MS && this.deps.jobs.runningSince(message.id) === null) {
        this.file = { ...this.file, messages: this.file.messages.map((m) => (m.id === message.id ? { ...m, missed: true } : m)) }
        // A launchd calendar job would come round again next year.
        fireAndForget(this.deps.os.remove(message.id), 'schedule')
        touched = true
      }
    }
    if (!touched) return
    this.save()
    this.changed()
  }

  /** The OS job sent it: the schedule becomes a notice, shown once in that chat. */
  private toNotice(message: ScheduledMessage, result: JobResult): void {
    const ok = result.code === 0
    const notice: ScheduleNotice = {
      id: message.id, sessionId: message.sessionId, text: message.text, at: result.at, ok, whileClosed: true,
      detail: ok ? null : (result.logTail !== '' ? result.logTail : `claude exited with ${String(result.code)}`),
    }
    this.file = { messages: this.file.messages.filter((m) => m.id !== message.id), notices: [...this.file.notices.filter((n) => n.id !== message.id), notice] }
    this.deps.jobs.remove(message.id)
  }

  private arm(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.disposed || !this.started) return
    const waiting = this.file.messages.filter((m) => m.missed !== true)
    if (waiting.length === 0) return
    const now = this.now()
    // One the OS job is sending is looked at again on the in-flight beat, not at its (past) time.
    const ours = waiting.filter((m) => this.deps.jobs.runningSince(m.id) === null)
    const soonest = ours.length === 0 ? Infinity : Math.min(...ours.map((m) => this.dueAt(m)))
    const cap = ours.length < waiting.length ? IN_FLIGHT_RECHECK_MS : MAX_TIMER_MS
    const delay = Math.min(Math.max(0, soonest - now), cap)
    this.timer = setTimeout(() => { this.timer = null; fireAndForget(this.fireDue(), 'schedule') }, delay)
  }

  private dueAt(message: ScheduledMessage): number { return Math.max(message.at, this.retryAt.get(message.id) ?? 0) }

  private async fireDue(): Promise<void> {
    const now = this.now()
    for (const message of this.file.messages.filter((m) => m.missed !== true && this.dueAt(m) <= now)) await this.fire(message)
    this.arm()
  }

  /** Sends it, unless the OS job did or is at it. Resolves with why when it could not go now and is kept. */
  private async fire(message: ScheduledMessage): Promise<NotNowError | null> {
    // Cancelled or edited while the ones due before it were being sent.
    if (this.firing.has(message.id) || !this.file.messages.includes(message)) return null
    this.firing.add(message.id)
    try {
      const result = this.deps.jobs.result(message.id)
      if (result !== null) {
        this.toNotice(message, result)
        this.save()
        this.changed()
        return null
      }
      const runningSince = this.deps.jobs.runningSince(message.id)
      if (runningSince !== null) {
        // The OS job is sending it; one that never finished may have sent it, so it is not sent again.
        if (this.now() - runningSince < STALE_RUNNING_MS) return null
        this.toNotice(message, { code: -1, at: runningSince, logTail: this.deps.jobs.logTail(message.id) || 'The send while Apiary was closed did not finish.' })
        this.save()
        this.changed()
        return null
      }
      this.sending.add(message.id)
      await this.dropJob(message.id)
      if (!this.file.messages.some((m) => m.id === message.id)) return null
      this.save()
      this.changed()
      return await this.deliver(message)
    } finally {
      this.sending.delete(message.id)
      this.firing.delete(message.id)
      this.arm()
    }
  }

  private async deliver(message: ScheduledMessage): Promise<NotNowError | null> {
    let failure: ScheduleNotice | null = null
    try {
      await this.deps.deliver(message.sessionId, message.text)
      log.info('schedule', 'sent', { id: message.id, sessionId: message.sessionId })
    } catch (error) {
      if (error instanceof NotNowError) {
        await this.keep(message, error)
        return error
      }
      const detail = errorMessage(error)
      log.warn('schedule', 'send failed', { id: message.id, sessionId: message.sessionId, error: detail })
      failure = this.unsent(message, detail)
    }
    this.retryAt.delete(message.id)
    this.file = {
      messages: this.file.messages.filter((m) => m.id !== message.id),
      notices: failure === null ? this.file.notices : [...this.file.notices.filter((n) => n.id !== message.id), failure],
    }
    this.save()
    this.changed()
    return null
  }

  private unsent(message: ScheduledMessage, detail: string): ScheduleNotice {
    return { id: message.id, sessionId: message.sessionId, text: message.text, at: this.now(), ok: false, whileClosed: false, detail }
  }

  /** Nothing went: it waits for another try, and is shown as missed once it is too old to go on its own. */
  private async keep(message: ScheduledMessage, why: NotNowError): Promise<void> {
    log.info('schedule', 'not now', { id: message.id, sessionId: message.sessionId, reason: why.message })
    this.sending.delete(message.id)
    const now = this.now()
    // Cancelled while it was being tried.
    const kept = this.file.messages.some((m) => m.id === message.id)
    if (kept && message.at < now - MISSED_AFTER_MS) {
      this.retryAt.delete(message.id)
      this.file = { ...this.file, messages: this.file.messages.map((m) => (m.id === message.id ? { ...m, missed: true } : m)) }
    } else if (kept) {
      this.retryAt.set(message.id, now + NOT_NOW_RETRY_MS)
    }
    this.save()
    this.changed()
    // "Send now" on one still ahead took its OS job away.
    if (kept && message.at > now) await this.restoreJob(message)
  }

  private async restoreJob(message: ScheduledMessage): Promise<void> {
    try {
      const { cwd, provider = 'claude' } = this.deps.session(message.sessionId)
      if (this.deps.capabilities(provider).sessions.schedule === 'always' && !this.waitsForQuit(message)) await this.registerJob(message, cwd)
    } catch (error) {
      log.warn('schedule', 'could not put the OS job back', { id: message.id, error: errorMessage(error) })
    }
  }

  private async registerJob(message: ScheduledMessage, cwd: string): Promise<void> {
    if (!(await this.osReady())) return
    try {
      this.deps.jobs.write(message.id, {
        sessionId: message.sessionId, cwd, text: message.text, at: message.at, jobKind: this.deps.os.kind,
        ...this.deps.launch(message.account ?? ''),
      })
      await this.deps.os.register(message.id, message.at)
    } catch (error) {
      // Apiary's own timer still sends it while Apiary is open.
      log.warn('schedule', 'could not register the OS job', { id: message.id, error: errorMessage(error) })
    }
  }

  private async dropJob(id: string): Promise<void> {
    try {
      await this.deps.os.remove(id)
    } catch (error) {
      log.warn('schedule', 'could not remove the OS job', { id, error: errorMessage(error) })
    }
    this.deps.jobs.remove(id)
  }

  private onDisk(): ScheduleFile {
    const out = this.file.messages.filter((m) => this.sending.has(m.id))
    if (out.length === 0) return this.file
    return {
      messages: this.file.messages.filter((m) => !this.sending.has(m.id)),
      notices: [...this.file.notices.filter((n) => !out.some((m) => m.id === n.id)), ...out.map((m) => this.unsent(m, CUT_OFF))],
    }
  }

  private save(): void {
    try {
      this.deps.store.save(this.onDisk())
    } catch (error) {
      log.warn('schedule', 'could not save the schedules', { error: errorMessage(error) })
    }
  }

  private changed(): void { this.deps.onChanged(this.state()) }
}
