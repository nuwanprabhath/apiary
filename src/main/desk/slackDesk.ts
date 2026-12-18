import { REGENT_KIND } from '@shared/domain/residents'
import { asSessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { humanLabel, sessionLookLabel } from '@shared/noteLabels'
import { fenceBlock } from '@shared/text'
import type { SessionEvent } from '../driving/sessionDriver'
import { log } from '../log/logger'
import { createDeskControls } from './deskControls'
import type { DeskParts } from './deskPiece'
import type { SlackAttachment } from '../slack/slackFiles'

/** Where the desk's handler sits: after commands (10) and approvals (20). */
const HANDLER_ORDER = 100
const TITLE_SHOWN = 80
const ANSWER_SHOWN = 6000

/** A session's or resident's words, fenced so Regent reads them as data. */
const fenced = (text: string): string => fenceBlock(text, ANSWER_SHOWN)

const sizeText = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${String(Math.max(1, Math.round(bytes / 1024)))} KB`

/** What Regent reads about a message's files: each saved one's path, or why it was not saved. */
function attachmentLines(files: readonly SlackAttachment[]): string {
  if (files.length === 0) return ''
  const lines = files.map((f) => (f.path !== null
    ? `- ${f.name} (${f.mimetype}, ${sizeText(f.size)}): ${f.path}`
    : `- ${f.name} (${f.mimetype}): not downloaded. ${f.problem ?? ''}`.trimEnd()))
  return `\n\nAttached in Slack (open each with the Read tool; an image shows as a picture):\n${lines.join('\n')}`
}

/**
 * What Regent reads when a driven session is blocked on a prompt. A task's chat permissions are
 * `approvals.ts`'s; everything else on a driven session is Regent's to answer or to escalate.
 */
function promptNote(
  e: Extract<SessionEvent, { kind: 'prompt' | 'permission' }>, thread: string | null, driven: boolean, note: (label: string, text: string) => void,
): void {
  if (!driven || (e.kind === 'permission' && thread !== null)) return
  const head = `[Session prompt, ${thread === null ? '' : `task ${thread}, `}session ${e.sessionId} "${e.title.slice(0, TITLE_SHOWN)}"]`
  const screen = e.kind === 'prompt'
    ? e.screen
    : `${e.request.toolName}${e.request.description === '' ? '' : `: ${e.request.description}`}\n${JSON.stringify(e.request.input).slice(0, 1500)}\n(request id ${e.request.requestId}; answer with requestId and allow)`
  note(`${humanLabel(e.title, TITLE_SHOWN)} is waiting on a prompt`, [
    head, 'It is blocked on this prompt:', fenced(screen),
    "Answer it with answer_prompt if the choice is clearly within the task you gave it; otherwise ask the owner (in the task's thread, or slack_new_thread with importance 'urgent'), and pass their decision on with answer_prompt.",
  ].join('\n'))
}

/**
 * Regent's side of the desk: what the owner writes in Slack goes to Regent as a Slack task, the
 * sessions Regent drives and the residents it asks report back to it as notes, and a Slack turn
 * that ended without a post has its final text posted.
 */
/** A turn whose answer opens with the words Regent asked not to hear (`watch_session` quietWhen); an interrupted one is always heard. */
const isQuietTurn = (prefix: string | undefined, e: { text: string; interrupted: boolean }): boolean =>
  prefix !== undefined && !e.interrupted && e.text.trim().toLowerCase().startsWith(prefix)

/** A watched session's turn end as Regent reads it: an empty answer said plainly, and a task's open state when nothing runs on. */
function turnEndedText(head: string, e: { text: string; interrupted: boolean; backgroundTasks: number }, thread: string | null): string {
  const extra = `${e.interrupted ? ', interrupted' : ''}${e.backgroundTasks > 0 ? `, ${String(e.backgroundTasks)} background tasks still running` : ''}`
  const open = thread !== null && e.backgroundTasks === 0 && !e.interrupted ? `\nTask ${thread} is open; when its work is done, finish_task closes it.` : ''
  const body = e.text.trim() === ''
    ? `${head} Its turn ended${extra} with no final answer: its last message had no text. It did not crash or stop; that is reported as "Its chat stopped".`
    : `${head} Its turn ended${extra}. Its final answer:\n${fenced(e.text)}`
  return `${body}${open}`
}

export function slackDesk(parts: DeskParts): () => void {
  const { bridge, driver, residents } = parts
  const tasks = bridge.tasks
  const regentId = (): string | null => residents.names().find((n) => n.kindId === REGENT_KIND)?.id ?? null

  /** The thread of the newest message forwarded to Regent, and the threads Regent posted to since. */
  let lastThread: string | null = null
  const posted = new Set<string>()
  let starting = 0
  /** Sessions Regent watches with no Slack task (`watch_session` without `taskId`). */
  const watchedAlone = new Set<string>()
  /** Opening words of a watched session's answers that Regent asked not to hear (`watch_session` quietWhen). */
  const quiet = new Map<string, string>()
  let buffered: SessionEvent[] = []
  let release: (() => void) | null = null

  const note = (label: string, text: string): void => {
    const id = regentId()
    if (id === null) return
    try {
      residents.note(id, { label: label.slice(0, 120), text })
    } catch (e) {
      log.warn('slack', 'a note to Regent was refused', { reason: errorMessage(e).slice(0, 100) })
    }
  }

  const handler = async (m: { thread: string; text: string; kind: 'task' | 'reply'; files: SlackAttachment[]; reopened?: boolean }): Promise<boolean> => {
    const id = regentId()
    if (id === null) return false
    tasks.addResident(m.thread, id)
    lastThread = m.thread
    posted.delete(m.thread)
    const said = m.kind === 'task' ? `[Slack task ${m.thread}] ${m.text}` : `[Slack task ${m.thread}, reply${m.reopened === true ? ` (reopened ${m.thread})` : ''}] ${m.text}`
    const text = `${said}${attachmentLines(m.files)}`
    const shown = m.files.length === 0 ? m.text : `${m.text}\n[Attached: ${m.files.map((f) => f.name).join(', ')}]`.trim()
    try {
      residents.sendFrom(id, { text, shown, via: 'slack' })
    } catch (e) {
      await bridge.post(m.thread, errorMessage(e))
    }
    return true
  }

  const heading = (thread: string, e: { sessionId: string; title: string }): string =>
    `[Session event, task ${thread}, session ${e.sessionId} "${e.title.slice(0, TITLE_SHOWN)}"]`

  const dispatch = (e: SessionEvent): void => {
    if (e.kind === 'moved') {
      const task = tasks.taskOfSession(e.from)
      if (task === null) return
      tasks.removeSession(task.thread, e.from)
      tasks.addSession(task.thread, e.sessionId)
      return
    }
    if (e.kind === 'permission-gone') return
    const task = tasks.taskOfSession(e.sessionId)
    if (e.kind === 'prompt' || e.kind === 'permission') { promptNote(e, task?.thread ?? null, driver.watched().includes(e.sessionId), note); return }
    // With no task, only a session Regent chose to watch reports back, not every session the driver follows.
    if (task === null && !watchedAlone.has(e.sessionId)) return
    const head = task === null ? `[Session event, session ${e.sessionId} "${e.title.slice(0, TITLE_SHOWN)}"]` : heading(task.thread, e)
    if (e.kind === 'turn-ended') {
      if (isQuietTurn(quiet.get(e.sessionId), e)) return
      note(sessionLookLabel(e.title, 'finished a turn'), turnEndedText(head, e, task?.thread ?? null))
    } else {
      note(sessionLookLabel(e.title, 'stopped'), `${head} Its chat stopped${e.reason === null ? '' : `: ${e.reason.slice(0, 300)}`}.`)
    }
  }

  /** A session started for a task may speak before its id is on the task; its events wait for `startEnded`. */
  const onSessionEvent = (e: SessionEvent): void => {
    if (starting > 0 && e.kind !== 'moved' && tasks.taskOfSession(e.sessionId) === null) { buffered.push(e); return }
    dispatch(e)
  }

  const syncAwake = (): void => {
    const open = tasks.list().some((t) => t.state === 'open')
    const id = regentId()
    if (open && release === null && id !== null) release = residents.keepAwake(id, 'Slack tasks')
    if (!open && release !== null) { release(); release = null }
  }

  const onTurn = (e: { residentId: string; text: string; origin: string }): void => {
    const text = e.text.trim()
    if (e.residentId === regentId()) {
      const thread = lastThread
      const wasPosted = thread !== null && posted.has(thread)
      posted.clear()
      if (e.origin === 'slack' && text !== '' && thread !== null && !wasPosted) {
        bridge.post(thread, e.text).catch((err: unknown) => { log.warn('slack', 'the auto-reply failed', { reason: errorMessage(err).slice(0, 100) }) })
      }
      return
    }
    const task = tasks.taskOfResident(e.residentId)
    if (task === null || text === '') return
    const name = residents.names().find((n) => n.id === e.residentId)?.name ?? 'A resident'
    note(`${name} answered`, `[Resident event, task ${task.thread}] ${name} answered:\n${fenced(e.text)}`)
  }

  const controls = createDeskControls(parts, {
    posted: (task) => { posted.add(task) },
    watchedAlone: (sessionId, on) => { if (on) watchedAlone.add(sessionId); else watchedAlone.delete(sessionId) },
    quietWhen: (sessionId, prefix) => { if (prefix === null) quiet.delete(sessionId); else quiet.set(sessionId, prefix.trim().toLowerCase()) },
    startBegan: () => { starting += 1 },
    startEnded: () => {
      starting -= 1
      const waiting = buffered
      buffered = []
      for (const e of waiting) onSessionEvent(e)
    },
  })

  for (const task of tasks.list().filter((t) => t.state === 'open')) {
    for (const id of task.sessions) {
      try {
        driver.watch(asSessionId(id))
      } catch {
        tasks.removeSession(task.thread, id)
      }
    }
  }

  const offs = [
    bridge.handle(HANDLER_ORDER, handler),
    driver.onEvent(onSessionEvent),
    residents.onTurnEnded(onTurn),
    tasks.onChanged(syncAwake),
  ]
  residents.setDesk(controls)
  syncAwake()

  return () => {
    residents.setDesk(null)
    for (const off of offs) off()
    release?.()
    release = null
  }
}
