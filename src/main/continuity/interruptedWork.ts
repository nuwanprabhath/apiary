import type { BackgroundTask } from '@shared/backgroundTasks'
import type { ChatState } from '@shared/domain/chat'
import type { ProviderId, SessionProvider } from '@shared/domain/ids'
import type { ResidentPermissionRequest } from '@shared/domain/residents'
import { PROVIDERS } from '@shared/providers'

export type WorkKind = 'terminal' | 'chat' | 'resident'

export interface StoppedTask { kind: 'shell' | 'agent'; description: string; command: string | null }

/** A job the session scheduled for itself with Claude Code's CronCreate; it fires only while that claude runs. */
export interface StoppedJob { id: string; schedule: string; prompt: string }

export interface JobSource {
  read: (sessionId: string, now: number) => Promise<readonly StoppedJob[]>
  lastKnown: (sessionId: string, now: number) => readonly StoppedJob[]
}

/** CronCreate is Claude Code's: a session of another provider has no scheduled job to bring back. */
export function claudeJobsOnly(providerOf: (sessionId: string) => SessionProvider | null, source: JobSource): JobSource {
  const claude = (id: string): boolean => (providerOf(id) ?? 'claude') === 'claude'
  return {
    read: (id, now) => (claude(id) ? source.read(id, now) : Promise.resolve([])),
    lastKnown: (id, now) => (claude(id) ? source.lastKnown(id, now) : []),
  }
}

export interface InterruptedEntry {
  id: string
  kind: WorkKind
  residentId: string | null
  midTurn: boolean
  tasks: StoppedTask[]
  /** The question it was waiting on: its text, `''` when it could not be read, null when not waiting. */
  question: string | null
  /** Its live scheduled jobs. An entry with nothing else is an idle session, not interrupted work. */
  jobs: StoppedJob[]
}

/** `takenAt` is when the sessions were last seen like this, within `LOG_REFRESH_MS` of the end of a run that did not quit. */
export interface WorkLog { takenAt: number; entries: InterruptedEntry[] }

export interface RestartReason { reason: 'update'; from: string; to: string; at: number }

export type StartCause = 'update' | 'crash' | 'quit'

/** A reason older than this was not the update that ended the last run. */
const REASON_MAX_AGE_MS = 30 * 60_000
/** A log older than this describes work too stale to carry on. */
const LOG_MAX_AGE_MS = 2 * 60 * 60_000

function stopped(tasks: readonly BackgroundTask[]): StoppedTask[] {
  return tasks.map((t) => ({ kind: t.kind, description: t.description, command: t.command }))
}

function held(jobs: readonly StoppedJob[]): StoppedJob[] {
  return jobs.map((j) => ({ id: j.id, schedule: j.schedule, prompt: j.prompt }))
}

/** Whether a turn, a task or a question was cut off, rather than only scheduled jobs. */
export function wasInterrupted(entry: InterruptedEntry): boolean {
  return entry.midTurn || entry.tasks.length > 0 || entry.question !== null
}

function entryOrNull(entry: InterruptedEntry): InterruptedEntry | null {
  return wasInterrupted(entry) || entry.jobs.length > 0 ? entry : null
}

export interface TerminalReading {
  /** The session's id, which the pty's may not be. */
  id: string
  screen: string
  lastOutputAt: number
  now: number
  alive: boolean
  /** Whose program the terminal runs; Claude when not given. */
  provider?: ProviderId
  /** Asked for every live terminal: a turn or a prompt on screen does not mean no task runs behind it. */
  tasks: () => Promise<BackgroundTask[]>
  jobs: () => Promise<readonly StoppedJob[]>
}

/** A terminal session's pty: mid-turn, waiting on a prompt, or idle, with the background tasks it runs and the jobs it scheduled. */
export async function classifyTerminal(r: TerminalReading): Promise<InterruptedEntry | null> {
  const profile = PROVIDERS[r.provider ?? 'claude'].screen
  const { status } = profile.explain(r.screen, r.lastOutputAt, r.now, r.alive)
  if (status !== 'running' && status !== 'waiting' && status !== 'idle') return null
  return entryOrNull({
    id: r.id, kind: 'terminal', residentId: null,
    midTurn: status === 'running',
    tasks: stopped(await r.tasks()),
    question: status === 'waiting' ? profile.question(r.screen)?.question ?? '' : null,
    jobs: held(await r.jobs()),
  })
}

/** Two terminals on one session make one entry: whatever either was doing stopped, and it is resumed once. */
export function onePerSession(terminals: readonly InterruptedEntry[]): InterruptedEntry[] {
  const byId = new Map<string, InterruptedEntry>()
  for (const entry of terminals) {
    const seen = byId.get(entry.id)
    // Tasks and jobs come from the session's transcript, so both terminals read the same ones.
    byId.set(entry.id, seen === undefined ? entry : { ...seen, midTurn: seen.midTurn || entry.midTurn, question: seen.question ?? entry.question })
  }
  return [...byId.values()]
}

type ChatReading = Pick<ChatState, 'sessionId' | 'status' | 'permissions' | 'backgroundTasks'>

/** A live chat: a turn, pending permissions, background tasks or scheduled jobs. */
export function classifyChat(chat: ChatReading, jobs: readonly StoppedJob[]): InterruptedEntry | null {
  if (chat.status === 'exited') return null
  const asked = chat.permissions[0]
  return entryOrNull({
    id: chat.sessionId, kind: 'chat', residentId: null,
    midTurn: chat.status === 'busy',
    tasks: stopped(chat.backgroundTasks ?? []),
    question: asked === undefined ? null : (asked.description !== '' ? asked.description : `permission to use ${asked.toolName}`),
    jobs: held(jobs),
  })
}

export interface ResidentReading {
  residentId: string
  busy: boolean
  backgroundTasks: string[]
  permissions: ResidentPermissionRequest[]
}

export function classifyResident(r: ResidentReading): InterruptedEntry | null {
  const asked = r.permissions[0]
  return entryOrNull({
    id: r.residentId, kind: 'resident', residentId: r.residentId,
    midTurn: r.busy,
    tasks: r.backgroundTasks.map((description) => ({ kind: 'shell', description, command: null })),
    question: asked === undefined ? null : asked.summary,
    jobs: [],
  })
}

function startCause(reason: RestartReason | null, crashed: boolean, now: number): StartCause {
  if (reason !== null && now - reason.at >= 0 && now - reason.at < REASON_MAX_AGE_MS) return 'update'
  return crashed ? 'crash' : 'quit'
}

export interface StartInput {
  log: WorkLog | null
  reason: RestartReason | null
  crashed: boolean
  now: number
  settings: { resumeInterrupted: boolean; resumeAfterCrash: boolean }
  /** Whether an entry's session is still in the store with its folder on disk. */
  stillThere: (entry: InterruptedEntry) => boolean
}

export interface StartDecision {
  cause: StartCause
  resumeOn: boolean
  /** The entries to resume: empty when resuming is off. */
  resume: InterruptedEntry[]
  kept: number
  dropped: number
  counts: { midTurn: number; tasks: number; waiting: number; jobs: number }
}

export function decideStart(input: StartInput): StartDecision {
  const cause = startCause(input.reason, input.crashed, input.now)
  const all = input.log?.entries ?? []
  const fresh = input.log !== null && input.now - input.log.takenAt <= LOG_MAX_AGE_MS
  const kept = fresh ? all.filter((e) => input.stillThere(e)) : []
  const resumeOn = (cause === 'update' && input.settings.resumeInterrupted)
    || (cause === 'crash' && input.settings.resumeAfterCrash)
  return {
    cause, resumeOn,
    resume: resumeOn ? kept : [],
    kept: kept.length,
    dropped: all.length - kept.length,
    counts: {
      midTurn: kept.filter((e) => e.midTurn).length,
      tasks: kept.filter((e) => e.tasks.length > 0).length,
      waiting: kept.filter((e) => e.question !== null).length,
      jobs: kept.filter((e) => e.jobs.length > 0).length,
    },
  }
}
