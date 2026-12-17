import type { WorktreeCreateRequest } from '@shared/domain/git'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { ignoreErrors } from '@shared/ignoreErrors'
import type { OfferAction } from '@shared/domain/proactive'
import { REGENT_KIND } from '@shared/domain/residents'
import type { DeskControls } from './deskControl'
import { ANSWER_PROMPT_DESCRIPTION, ANSWER_PROMPT_PROPERTIES, answerAsMessage, driveAnswer, parseAnswerPrompt, type AnswerArgs } from './answerPromptInput'
import { folderLine, NAME_MAX, parseWorktree } from './worktreeInput'
import { fail, ok, reportSpent, text, tool, type Tool, type ToolDeps, type ToolResult } from './toolKit'

export const NOT_CONNECTED = 'Slack is not connected on this machine.'
export const UNKNOWN_CALLER = 'This call could not be tied to a resident, so nothing was done.'
const PROACTIVE_OFF = 'Proactive mode is off, so nothing was done.'
const PROACTIVE_SLACK = 'A proactive turn does not post to Slack: offer, and Apiary reaches the owner with it.'
const INVESTIGATIONS_NEED_MODE = 'Investigations run only while proactive mode is on, so no session was started.'
const TASK_ID = /^\d{9,12}\.\d{1,8}$/
const DESK_TEXT_MAX = 20000
const TASK_HELP = 'taskId is the Slack task id from the "[Slack task <id>]" message, like 1700000000.123456.'

const taskIdSchema = { taskId: { type: 'string', description: 'The Slack task this is for, from the "[Slack task <id>]" message.' } }
const sessionIdSchema = { sessionId: { type: 'string', description: 'A session id from find_sessions.' } }

/** Runs `body` with the desk's controls, or says Slack is not connected. Any throw becomes an error result. */
async function withDesk(deps: ToolDeps, body: (desk: DeskControls) => Promise<ToolResult> | ToolResult): Promise<ToolResult> {
  try {
    const desk = deps.desk?.() ?? null
    if (desk === null) return fail(NOT_CONNECTED)
    return await body(desk)
  } catch (e) {
    return fail(errorMessage(e).slice(0, 300))
  }
}

/** `null` when absent; a sentence when present but not a task id. */
function optionalTask(v: unknown): string | null | { problem: string } {
  if (v === undefined || v === null) return null
  return typeof v === 'string' && TASK_ID.test(v) ? v : { problem: TASK_HELP }
}

/** Whether the desk says so; a desk that cannot be read says no, and the call goes on to its own checks. */
function serves(deps: ToolDeps, ask: (slack: DeskControls['slack']) => boolean): boolean {
  return ignoreErrors(() => { const d = deps.desk?.() ?? null; return d !== null && ask(d.slack) }, 'an unreadable desk means no task authority; the gate decides') ?? false
}

/**
 * A tool that acts. In a proactive turn the gate comes first (it spends the offer it allows);
 * whatever then happens is reported on that offer, so an approval is never left `delegated`.
 */
async function withWrite(
  deps: ToolDeps, residentId: string, action: OfferAction, offerId: string | null,
  body: (desk: DeskControls, slotId: string | null) => Promise<ToolResult> | ToolResult,
): Promise<ToolResult> {
  // Only Regent has proactive turns; no other resident is gated.
  // The kind is read whether or not the resident is still enabled: a Regent turned off mid-turn is still Regent.
  const kind = deps.residents.kindOf(residentId)
  if (kind === null) return fail(UNKNOWN_CALLER)
  if (kind !== REGENT_KIND) return withDesk(deps, (d) => body(d, null))
  // The person's task covers its own sessions, whatever the turn became (a session note can make it `note`).
  if (action.kind === 'sendToSession' && serves(deps, (s) => s.servesSession(action.sessionId, residentId))) return withDesk(deps, (d) => body(d, null))
  const origin = deps.residents.currentOrigin(residentId)
  const control = deps.proactive?.() ?? null
  if (control === null) {
    // Proactive mode is off: only a person's own request may still write.
    return origin === 'user' || origin === 'slack' ? withDesk(deps, (d) => body(d, null)) : fail(PROACTIVE_OFF)
  }
  const verdict = control.gate({ action, offerId, origin })
  if (!verdict.ok) return fail(verdict.why)
  const own = origin === 'user' || origin === 'slack'
  const held = own ? null : await control.guard(action, verdict.offerId)
  if (held !== null && !held.ok) {
    if (!held.settled) reportSpent(control, verdict.offerId, false, held.why)
    return fail(held.why)
  }
  const result = await withDesk(deps, (d) => body(d, held?.ok === true ? held.slotId : null))
  if (result.isError) held?.release()
  reportSpent(control, verdict.offerId, !result.isError, result.text)
  return result
}

/** A refusal for Regent's proactive turn, whose Slack output goes through offers and the brief (`proactiveSlack`); null otherwise. */
function notProactive(deps: ToolDeps, residentId: string, taskId: string): ToolResult | null {
  // A post into the thread of a task the person opened and this resident serves is the task's own output, whatever opened the turn.
  if (serves(deps, (s) => s.servesTask(taskId, residentId))) return null
  if (deps.residents.kindOf(residentId) !== REGENT_KIND || deps.residents.currentOrigin(residentId) !== 'proactive') return null
  return fail(PROACTIVE_SLACK)
}

function optionalWorktree(w: WorktreeCreateRequest | null): { worktree?: { name: string; branch: string } } {
  return w === null || (w.branch.kind !== 'new' && w.branch.kind !== 'local') ? {} : { worktree: { name: w.name, branch: w.branch.branch } }
}

/** The resident's id for the name the agent gave; the name itself when none matches (the call then fails on its own). */
const residentIdOf = (deps: ToolDeps, name: string): string =>
  deps.residents.names().find((r) => r.name.toLowerCase() === name.toLowerCase())?.id ?? name

const offerIdOf = (a: Record<string, unknown>): string | null => text(a.offerId, 64)
const offerIdSchema = { offerId: { type: 'string', description: 'The approved offer this carries out, when you act on your own.' } }

function sessionOf(a: Record<string, unknown>): string | null {
  return typeof a.sessionId === 'string' && a.sessionId !== '' ? a.sessionId : null
}

function known(id: string, deps: ToolDeps): { id: SessionId; title: string } | string {
  const found = deps.session(id)
  return found === null ? `Unknown session id: ${id.slice(0, 80)}` : { id: asSessionId(id), title: found.title }
}

interface SessionArgs { sessionId: string; taskId: string | null }

function parseSessionTask(a: Record<string, unknown>): SessionArgs | string {
  const sessionId = sessionOf(a)
  if (sessionId === null) return 'sessionId is required.'
  const task = optionalTask(a.taskId)
  return typeof task === 'object' && task !== null ? task.problem : { sessionId, taskId: task }
}

interface StartArgs { folderId: string; text: string; worktree: WorktreeCreateRequest | null; taskId: string | null; offerId: string | null; investigate: boolean }

const DRIVE = 'sessions.drive' as const
const DELEGATE = 'residents.delegate' as const
const SLACK = 'slack.post' as const

export const DESK_TOOLS: Tool[] = [
  tool<Record<string, never>>({
    name: 'list_folders', capability: DRIVE,
    description: 'The folders and worktrees a new session can start in: name, id, branch.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_a, _c, deps) => withDesk(deps, (d) => {
      const folders = d.drive.folders()
      return ok(folders.length === 0 ? 'No folders.' : folders.map(folderLine).join('\n'))
    }),
  }),
  tool<SessionArgs & { text: string; offerId: string | null }>({
    name: 'send_to_session', capability: DRIVE,
    description: 'Send a message to an existing session as the user would. With taskId, Apiary watches the session for that Slack task and tells you what it does.',
    inputSchema: { type: 'object', properties: { ...sessionIdSchema, text: { type: 'string' }, ...taskIdSchema, ...offerIdSchema }, required: ['sessionId', 'text'] },
    parse: (a) => {
      const base = parseSessionTask(a)
      const body = text(a.text, DESK_TEXT_MAX)
      if (typeof base === 'string') return base
      return body === null ? `text is 1 to ${String(DESK_TEXT_MAX)} characters.` : { ...base, text: body, offerId: offerIdOf(a) }
    },
    run: (a, call, deps) => withWrite(deps, call.residentId, { kind: 'sendToSession', sessionId: a.sessionId, message: a.text }, a.offerId, async (d) => {
      const s = known(a.sessionId, deps)
      if (typeof s === 'string') return fail(s)
      const how = await d.drive.send(s.id, a.text, a.taskId)
      return ok(how === 'sent' ? `Sent to ${s.title}.` : `Typed into ${s.title}'s terminal; it is mid-turn, so Claude takes the message in when that turn ends. Apiary does not watch a terminal's turns.`)
    }),
  }),
  tool<AnswerArgs>({
    name: 'answer_prompt', capability: DRIVE,
    description: ANSWER_PROMPT_DESCRIPTION,
    inputSchema: { type: 'object', properties: { ...sessionIdSchema, ...offerIdSchema, ...ANSWER_PROMPT_PROPERTIES }, required: ['sessionId'] },
    parse: (a) => { const id = sessionOf(a); return id === null ? 'sessionId is required.' : parseAnswerPrompt(a, id, offerIdOf(a)) },
    run: (a, call, deps) => withWrite(deps, call.residentId, { kind: 'sendToSession', sessionId: a.sessionId, message: answerAsMessage(a) }, a.offerId, async (d) => {
      const s = known(a.sessionId, deps)
      return typeof s === 'string' ? fail(s) : ok(await driveAnswer(d.drive, s.id, a))
    }),
  }),
  tool<StartArgs>({
    name: 'start_session', capability: DRIVE,
    description: 'Start a new session in a folder (from list_folders), optionally in a new worktree, with the request as its first message. With taskId, Apiary watches it for that Slack task.',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string' }, text: { type: 'string' }, ...taskIdSchema, ...offerIdSchema,
        investigate: { type: 'boolean', description: 'True when the session only looks into a problem.' },
        worktree: {
          type: 'object',
          properties: { name: { type: 'string' }, branch: { type: 'string' }, newBranch: { type: 'boolean' }, from: { type: 'string' } },
          required: ['name', 'branch', 'newBranch'],
        },
      },
      required: ['folderId', 'text'],
    },
    parse: (a) => {
      const folderId = text(a.folderId, NAME_MAX)
      const body = text(a.text, DESK_TEXT_MAX)
      const worktree = parseWorktree(a.worktree)
      const task = optionalTask(a.taskId)
      if (folderId === null) return 'folderId is required (from list_folders).'
      if (body === null) return `text is 1 to ${String(DESK_TEXT_MAX)} characters.`
      if (typeof worktree === 'string') return worktree
      if (typeof task === 'object' && task !== null) return task.problem
      if (a.investigate === true && task !== null) return 'An investigation is not tied to a Slack task: leave taskId out.'
      return { folderId, text: body, worktree, taskId: task, offerId: offerIdOf(a), investigate: a.investigate === true }
    },
    run: (a, call, deps) => withWrite(deps, call.residentId, { kind: 'startSession', folderId: a.folderId, message: a.text, investigate: a.investigate, ...optionalWorktree(a.worktree) }, a.offerId, async (d, slotId) => {
      if (a.investigate) {
        const control = deps.proactive?.() ?? null
        if (control === null) return fail(INVESTIGATIONS_NEED_MODE)
        return ok((await control.investigate({ folderId: a.folderId, message: a.text, worktree: a.worktree, slotId })).text)
      }
      const started = await d.drive.start(a.folderId, a.text, a.worktree, a.taskId)
      return ok(`Started a new session in ${started.folderName} (id: ${started.sessionId}).`)
    }),
  }),
  tool<{ sessionId: string; offerId: string | null }>({
    name: 'interrupt_session', capability: DRIVE,
    description: 'Stop the session\'s current turn.',
    inputSchema: { type: 'object', properties: { ...sessionIdSchema, ...offerIdSchema }, required: ['sessionId'] },
    parse: (a) => { const id = sessionOf(a); return id === null ? 'sessionId is required.' : { sessionId: id, offerId: offerIdOf(a) } },
    // For the gate only, an interrupt counts as a nudge: a `sendToSession` whose message is `<interrupt>`.
    run: (a, call, deps) => withWrite(deps, call.residentId, { kind: 'sendToSession', sessionId: a.sessionId, message: '<interrupt>' }, a.offerId, (d) => {
      const s = known(a.sessionId, deps)
      if (typeof s === 'string') return fail(s)
      d.drive.interrupt(s.id)
      return ok(`Interrupted ${s.title}.`)
    }),
  }),
  tool<SessionArgs>({
    name: 'watch_session', capability: DRIVE,
    description: 'Watch a session: Apiary tells you when each of its turns ends, with its final answer. With taskId you get it as "[Session event, task <id>, session <id>]" for that Slack task; without one, as "[Session event, session <id>]".',
    inputSchema: { type: 'object', properties: { ...sessionIdSchema, ...taskIdSchema }, required: ['sessionId'] },
    parse: parseSessionTask,
    run: (a, _c, deps) => withDesk(deps, (d) => {
      const s = known(a.sessionId, deps)
      if (typeof s === 'string') return fail(s)
      d.drive.watch(s.id, a.taskId)
      return ok(`Watching ${s.title}.`)
    }),
  }),
  tool<{ sessionId: string }>({
    name: 'unwatch_session', capability: DRIVE,
    description: 'Stop watching a session.',
    inputSchema: { type: 'object', properties: sessionIdSchema, required: ['sessionId'] },
    parse: (a) => { const id = sessionOf(a); return id === null ? 'sessionId is required.' : { sessionId: id } },
    run: (a, _c, deps) => withDesk(deps, (d) => {
      const s = known(a.sessionId, deps)
      if (typeof s === 'string') return fail(s)
      d.drive.unwatch(s.id)
      return ok(`No longer watching ${s.title}.`)
    }),
  }),
  tool<Record<string, never>>({
    name: 'list_residents', capability: DELEGATE,
    description: 'The other residents (name, kind, state, setup), such as the MR desk.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_a, call, deps) => withDesk(deps, () => {
      const lines = deps.residents.names().filter((r) => r.id !== call.residentId)
        .map((r) => `- ${r.name} · ${r.kindId} · ${r.state} · ${r.setupNeeded ?? 'set up'}`)
      return ok(lines.length === 0 ? 'No other residents.' : lines.join('\n'))
    }),
  }),
  tool<{ name: string; text: string; taskId: string | null; offerId: string | null }>({
    name: 'ask_resident', capability: DELEGATE,
    description: 'Send another resident a message. With taskId, its answer comes back to you as a "[Resident event]" for that Slack task.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string' }, ...taskIdSchema, ...offerIdSchema }, required: ['name', 'text'] },
    parse: (a) => {
      const name = text(a.name, NAME_MAX)
      const body = text(a.text, DESK_TEXT_MAX)
      const task = optionalTask(a.taskId)
      if (name === null || body === null) return `name and text (1 to ${String(DESK_TEXT_MAX)} characters) are required.`
      return typeof task === 'object' && task !== null ? task.problem : { name, text: body, taskId: task, offerId: offerIdOf(a) }
    },
    run: (a, call, deps) => delegate(deps, call.residentId, a.taskId, { kind: 'askResident', residentId: residentIdOf(deps, a.name), message: a.text }, a.offerId, () => deps.residents.ask(call.residentId, a.name, a.text), (n) => `Asked ${n}.`),
  }),
  tool<{ name: string; taskId: string | null; offerId: string | null }>({
    name: 'run_resident_check', capability: DELEGATE,
    description: 'Make another resident run its check now (the MR desk: check the MRs). With taskId, its answer comes back as a "[Resident event]".',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, ...taskIdSchema, ...offerIdSchema }, required: ['name'] },
    parse: (a) => {
      const name = text(a.name, NAME_MAX)
      const task = optionalTask(a.taskId)
      if (name === null) return 'name is required.'
      return typeof task === 'object' && task !== null ? task.problem : { name, taskId: task, offerId: offerIdOf(a) }
    },
    run: (a, call, deps) => delegate(deps, call.residentId, a.taskId, { kind: 'askResident', residentId: residentIdOf(deps, a.name), message: '<run check>' }, a.offerId, () => deps.residents.check(call.residentId, a.name), (n) => `${n} is running its check.`),
  }),
  tool<{ taskId: string; text: string }>({
    name: 'slack_post', capability: SLACK,
    description: 'Post one short message (Markdown) in the Slack task\'s thread, for the owner.',
    inputSchema: { type: 'object', properties: { ...taskIdSchema, text: { type: 'string' } }, required: ['taskId', 'text'] },
    parse: (a) => {
      const task = optionalTask(a.taskId)
      const body = text(a.text, DESK_TEXT_MAX)
      if (typeof task !== 'string') return TASK_HELP
      return body === null ? `text is 1 to ${String(DESK_TEXT_MAX)} characters.` : { taskId: task, text: body }
    },
    run: (a, call, deps) => notProactive(deps, call.residentId, a.taskId) ?? withDesk(deps, async (d) => { await d.slack.post(a.taskId, a.text); return ok('Posted.') }),
  }),
  tool<{ taskId: string; summary: string }>({
    name: 'finish_task', capability: SLACK,
    description: 'Post the summary in the thread and close the Slack task: its sessions are no longer watched.',
    inputSchema: { type: 'object', properties: { ...taskIdSchema, summary: { type: 'string' } }, required: ['taskId', 'summary'] },
    parse: (a) => {
      const task = optionalTask(a.taskId)
      const body = text(a.summary, DESK_TEXT_MAX)
      if (typeof task !== 'string') return TASK_HELP
      return body === null ? `summary is 1 to ${String(DESK_TEXT_MAX)} characters.` : { taskId: task, summary: body }
    },
    run: (a, call, deps) => notProactive(deps, call.residentId, a.taskId) ?? withDesk(deps, async (d) => { await d.slack.finish(a.taskId, a.summary); return ok('Task finished. A reply in the thread reopens it.') }),
  }),
  tool<Record<string, never>>({
    name: 'list_tasks', capability: SLACK,
    description: 'The open Slack tasks and the sessions being watched.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_a, _c, deps) => withDesk(deps, (d) => {
      const tasks = d.slack.openTasks()
      const watching = d.drive.watching()
      return ok([
        tasks.length === 0 ? 'No open tasks.' : `Open tasks:\n${tasks.join('\n')}`,
        watching.length === 0 ? 'No watched sessions.' : `Watched sessions:\n${watching.join('\n')}`,
      ].join('\n\n'))
    }),
  }),
]

/** Asks or checks another resident; with a task, that resident then works for it. */
function delegate(deps: ToolDeps, residentId: string, taskId: string | null, action: OfferAction, offerId: string | null, act: () => { id: string; name: string }, said: (name: string) => string): Promise<ToolResult> | ToolResult {
  return withWrite(deps, residentId, action, offerId, (d) => {
    const other = act()
    if (taskId !== null) d.slack.addResident(taskId, other.id)
    return ok(said(other.name))
  })
}
