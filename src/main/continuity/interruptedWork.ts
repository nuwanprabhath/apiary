import { explainActivity } from '@shared/activity'
import type { BackgroundTask } from '@shared/backgroundTasks'
import type { ChatState } from '@shared/domain/chat'
import type { ResidentPermissionRequest } from '@shared/domain/residents'
import { readTerminalPrompt } from '@shared/terminalPrompt'
import { fenceLine } from '@shared/text'
import { agentTime } from '@shared/time'

export type WorkKind = 'terminal' | 'chat' | 'resident'

export interface StoppedTask { kind: 'shell' | 'agent'; description: string; command: string | null }

/** One session that was mid-work or waiting on the person when the log was taken. */
export interface InterruptedEntry {
  /** The session id; a resident's own id for a resident. */
  id: string
  kind: WorkKind
  residentId: string | null
  midTurn: boolean
  tasks: StoppedTask[]
  /** The question it was waiting on: its text, `''` when it could not be read, null when not waiting. */
  question: string | null
}

export interface WorkLog { takenAt: number; entries: InterruptedEntry[] }

export interface RestartReason { reason: 'update'; from: string; to: string; at: number }

export type StartCause = 'update' | 'crash' | 'quit'

/** A reason older than this was not the update that ended the last run. */
export const REASON_MAX_AGE_MS = 30 * 60_000
/** A log older than this describes work too stale to carry on. */
export const LOG_MAX_AGE_MS = 2 * 60 * 60_000

const TEXT_MAX = 300

function stopped(tasks: readonly BackgroundTask[]): StoppedTask[] {
  return tasks.map((t) => ({ kind: t.kind, description: t.description, command: t.command }))
}

function entryOrNull(entry: InterruptedEntry): InterruptedEntry | null {
  return entry.midTurn || entry.tasks.length > 0 || entry.question !== null ? entry : null
}

export interface TerminalReading {
  id: string
  screen: string
  lastOutputAt: number
  now: number
  alive: boolean
  /** Asked only when the screen says idle. */
  tasks: () => Promise<BackgroundTask[]>
}

/** A terminal session's pty: mid-turn, waiting on a prompt, or idle with background tasks. */
export async function classifyTerminal(r: TerminalReading): Promise<InterruptedEntry | null> {
  const { status } = explainActivity(r.screen, r.lastOutputAt, r.now, r.alive)
  const base = { id: r.id, kind: 'terminal' as const, residentId: null }
  if (status === 'running') return { ...base, midTurn: true, tasks: [], question: null }
  if (status === 'waiting') return { ...base, midTurn: false, tasks: [], question: readTerminalPrompt(r.screen)?.question ?? '' }
  if (status !== 'idle') return null
  return entryOrNull({ ...base, midTurn: false, tasks: stopped(await r.tasks()), question: null })
}

type ChatReading = Pick<ChatState, 'sessionId' | 'status' | 'permissions' | 'backgroundTasks'>

/** A live chat: a turn, pending permissions or background tasks. */
export function classifyChat(chat: ChatReading): InterruptedEntry | null {
  if (chat.status === 'exited') return null
  const asked = chat.permissions[0]
  return entryOrNull({
    id: chat.sessionId, kind: 'chat', residentId: null,
    midTurn: chat.status === 'busy',
    tasks: stopped(chat.backgroundTasks ?? []),
    question: asked === undefined ? null : (asked.description !== '' ? asked.description : `permission to use ${asked.toolName}`),
  })
}

export interface ResidentReading {
  residentId: string
  busy: boolean
  /** Descriptions of its running background tasks. */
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
  })
}

export function startCause(reason: RestartReason | null, crashed: boolean, now: number): StartCause {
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
  counts: { midTurn: number; tasks: number; waiting: number }
}

/** What to do at start with the last run's log: R5's table. */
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
    },
  }
}

export interface NoteContext { cause: 'update' | 'crash'; at: number; from: string | null; to: string | null }

function bullet(task: StoppedTask): string {
  if (task.kind === 'agent') return `- background subagent: ${fenceLine(task.description, TEXT_MAX)}`
  const command = task.command === null ? '' : ` (${fenceLine(task.command, TEXT_MAX)})`
  return `- background shell task: ${fenceLine(task.description, TEXT_MAX)}${command}`
}

/** The message a resumed session is sent: what stopped, and what to do now (R7). */
export function resumeNote(ctx: NoteContext, entry: InterruptedEntry): string {
  const when = agentTime(ctx.at)
  const head = ctx.cause === 'update'
    ? `[Apiary update] Apiary was updated${ctx.from !== null && ctx.to !== null ? ` from ${ctx.from} to ${ctx.to}` : ''} and restarted at ${when}, which stopped:`
    : `[Apiary restart] Apiary stopped unexpectedly and started again at ${when}, which stopped:`
  const lines = [head]
  if (entry.midTurn) lines.push('- the turn you were in the middle of')
  for (const task of entry.tasks) lines.push(bullet(task))
  if (entry.question !== null) {
    lines.push(`- you were waiting on the person: ${entry.question === '' ? 'a question on your screen (its text could not be read)' : fenceLine(entry.question, TEXT_MAX)}`)
  }
  lines.push('Check what each left behind, rerun what still needs doing, and carry on where you left off. If you were waiting on the person, ask again.')
  if (ctx.cause === 'crash') {
    lines.push('If what you were running may have caused this (a heavy build, many agents at once), do not rerun it as it was: run it smaller, or ask the person first.')
  }
  return lines.join('\n')
}

/** R8's line for `apiary --update`; null when nothing was working. */
export function carryOnLine(count: number, resumeOn: boolean): string | null {
  if (count <= 0) return null
  const n = count === 1 ? '1 session is' : `${String(count)} sessions are`
  return resumeOn
    ? `${n} working; they will be told to carry on after the restart.\n`
    : `${n} working; they will stop (Settings → Updates to carry them on).\n`
}
