import { REGENT_KIND } from '@shared/domain/residents'
import { asSessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { humanLabel, sessionLookLabel } from '@shared/noteLabels'
import { fenceBlock } from '@shared/text'
import type { SessionEvent } from '../driving/sessionDriver'
import { log } from '../log/logger'
import { createDeskControls } from './deskControls'
import { notReceivedTail, TITLE_SHOWN } from './notReceived'
import type { DeskParts } from './deskPiece'
import type { SlackAttachment } from '../slack/slackFiles'
import { requestForRegent } from './requestText'
import { TurnHearing } from './turnHearing'

/** Where the desk's handler sits: after commands (10) and approvals (20). */
const HANDLER_ORDER = 100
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

interface OwnersMessage { thread: string; text: string; kind: 'task' | 'reply'; files: SlackAttachment[]; reopened?: boolean }

/** The owner's message as Regent reads it, and as the popup shows it. */
function forRegent(m: OwnersMessage): { text: string; shown: string } {
  const reply = m.kind === 'task' ? '' : `, reply${m.reopened === true ? ` (reopened ${m.thread})` : ''}`
  return {
    text: `[Slack task ${m.thread}${reply}] ${m.text}${attachmentLines(m.files)}`,
    shown: m.files.length === 0 ? m.text : `${m.text}\n[Attached: ${m.files.map((f) => f.name).join(', ')}]`.trim(),
  }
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
  const { outside, means } = e.kind === 'prompt' ? { outside: e.screen, means: null } : requestForRegent(e.request)
  note(`${humanLabel(e.title, TITLE_SHOWN)} is waiting on a prompt`, [
    head, 'It is blocked on this prompt:', fenced(outside), ...(means === null ? [] : [means]),
    "Answer it with answer_prompt if the choice is clearly within the task you gave it; otherwise ask the owner (in the task's thread, or slack_new_thread with importance 'urgent'), and pass their decision on with answer_prompt.",
  ].join('\n'))
}

/** A watched session's turn end as Regent reads it: an empty answer said plainly, and a task's open state when nothing runs on. */
function turnEndedText(head: string, e: { text: string; interrupted: boolean; backgroundTasks: number }, thread: string | null): string {
  const extra = `${e.interrupted ? ', interrupted' : ''}${e.backgroundTasks > 0 ? `, ${String(e.backgroundTasks)} background tasks still running` : ''}`
  const open = thread !== null && e.backgroundTasks === 0 && !e.interrupted ? `\nTask ${thread} is open; when its work is done, finish_task closes it.` : ''
  const body = e.text.trim() === ''
    ? `${head} Its turn ended${extra} with no final answer: its last message had no text. It did not crash or stop; that is reported as "Its chat stopped".`
    : `${head} Its turn ended${extra}. Its final answer:\n${fenced(e.text)}`
  return `${body}${open}`
}

/** Watches what the last run watched, for a task or without one; a session Apiary no longer knows is let go. */
function watchAgain({ bridge: { tasks }, driver, record: { watches }, reading }: DeskParts): void {
  for (const task of tasks.list().filter((t) => t.state === 'open')) {
    for (const id of task.sessions) {
      try {
        if (!reading.may(id)) { tasks.removeSession(task.thread, id); continue }
        driver.watch(asSessionId(id))
      } catch {
        tasks.removeSession(task.thread, id)
      }
    }
  }
  watches.pruneOlderThan(0)
  for (const { sessionId } of [...watches.list()]) {
    try {
      if (!reading.may(sessionId)) { watches.remove(sessionId); continue }
      driver.watch(sessionId)
    } catch {
      watches.remove(sessionId)
    }
  }
}

/** Ends every watch on a session that may no longer be read; it comes back only when asked for again. */
function endWithheld({ bridge: { tasks }, driver, record: { watches }, reading }: DeskParts, hearing: TurnHearing): void {
  const all = [...driver.watched(), ...watches.list().map((w) => w.sessionId), ...tasks.list().flatMap((t) => t.sessions.map(asSessionId))]
  for (const id of new Set(all)) {
    if (reading.may(id)) continue
    driver.unwatch(id)
    watches.remove(id)
    hearing.quietWhen(id, null)
    const task = tasks.taskOfSession(id)
    if (task !== null) tasks.removeSession(task.thread, id)
  }
}

/**
 * Regent's side of the desk: what the owner writes in Slack goes to Regent as a Slack task, the
 * sessions Regent drives and the residents it asks report back to it as notes, and a Slack turn
 * that ended without a post has its final text posted.
 */
export function slackDesk(parts: DeskParts): () => void {
  const { bridge, driver, residents } = parts
  const tasks = bridge.tasks
  const { watches, messages } = parts.record
  const regentId = (): string | null => residents.names().find((n) => n.kindId === REGENT_KIND)?.id ?? null

  /** The thread of the newest message Regent's claude was given, and the threads Regent posted to since. */
  let lastThread: string | null = null
  const posted = new Set<string>()
  let starting = 0
  const hearing = new TurnHearing(tasks, watches, parts.escalated)
  let buffered: SessionEvent[] = []
  let release: (() => void) | null = null

  /** False when the note could not go: no Regent, or one that is not ready. */
  const note = (label: string, text: string): boolean => {
    const id = regentId()
    if (id === null) return false
    try {
      residents.note(id, { label: label.slice(0, 120), text })
      return true
    } catch (e) {
      log.warn('slack', 'a note to Regent was refused', { reason: errorMessage(e).slice(0, 100) })
      return false
    }
  }

  const handler = async (m: OwnersMessage): Promise<boolean> => {
    const id = regentId()
    if (id === null) return false
    tasks.addResident(m.thread, id)
    try {
      // Not before: one that waits for another turn to end leaves that turn its own thread.
      residents.sendFrom(id, { ...forRegent(m), via: 'slack' }, () => {
        lastThread = m.thread
        posted.delete(m.thread)
        tasks.workingIn(id, m.thread)
      })
    } catch (e) {
      await bridge.post(m.thread, errorMessage(e))
    }
    return true
  }

  const heading = (thread: string, e: { sessionId: string; title: string }): string =>
    `[Session event, task ${thread}, session ${e.sessionId} "${e.title.slice(0, TITLE_SHOWN)}"]`

  const dispatch = (e: SessionEvent): void => {
    if (e.kind === 'moved') {
      watches.move(e.from, e.sessionId)
      const task = tasks.taskOfSession(e.from)
      if (task === null) return
      tasks.moveSession(task.thread, e.from, e.sessionId)
      return
    }
    if (e.kind === 'permission-gone' || !parts.reading.may(e.sessionId)) return
    watches.heard(e.sessionId)
    const task = tasks.taskOfSession(e.sessionId)
    if (e.kind === 'prompt' || e.kind === 'permission') { promptNote(e, task?.thread ?? null, driver.watched().includes(e.sessionId), note); return }
    // With no task, only a session Regent chose to watch reports back, not every session the driver follows.
    if (task === null && !watches.has(e.sessionId)) return
    const head = task === null ? `[Session event, session ${e.sessionId} "${e.title.slice(0, TITLE_SHOWN)}"]` : heading(task.thread, e)
    if (e.kind === 'turn-ended') {
      if (!hearing.hears(e)) return
      note(sessionLookLabel(e.title, 'finished a turn'), turnEndedText(head, e, task?.thread ?? null))
    } else {
      const lost = messages.lostIn(e.sessionId)
      if (note(sessionLookLabel(e.title, 'stopped'), `${head} Its chat stopped${e.reason === null ? '' : `: ${e.reason.slice(0, 300)}`}.${notReceivedTail(lost)}`)) messages.told(lost)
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
    watchedAlone: (sessionId, on) => { if (on) watches.add(sessionId); else watches.remove(sessionId) },
    quietWhen: (sessionId, words) => { hearing.quietWhen(sessionId, words) },
    startBegan: () => { starting += 1 },
    startEnded: () => {
      starting -= 1
      const waiting = buffered
      buffered = []
      for (const e of waiting) onSessionEvent(e)
    },
  })

  watchAgain(parts)

  const offs = [
    parts.reading.onChange(() => { endWithheld(parts, hearing) }),
    bridge.handle(HANDLER_ORDER, handler),
    driver.onEvent(onSessionEvent),
    residents.onTurnEnded(onTurn),
    tasks.onChanged(syncAwake),
    watches.onDropped((ids) => { for (const id of ids) if (tasks.taskOfSession(id) === null) driver.unwatch(id) }),
    messages.start(note),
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
