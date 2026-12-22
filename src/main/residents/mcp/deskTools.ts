import type { WorktreeCreateRequest } from '@shared/domain/git'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { titleShown } from '@shared/text'
import { notProactive, withDesk, withWrite } from './deskGuard'
import { ANSWER_PROMPT_DESCRIPTION, ANSWER_PROMPT_PROPERTIES, answerAsMessage, driveAnswer, parseAnswerPrompt, type AnswerArgs } from './answerPromptInput'
import { resumedNote } from './resumeLine'
import { sendToSession } from './sendAnswer'
import { folderLine, NAME_MAX, optionalWorktree, parseWorktree } from './worktreeInput'
import { fail, ok, text, tool, type Tool, type ToolDeps, type ToolResult } from './toolKit'
import type { OfferAction } from '@shared/domain/proactive'

const INVESTIGATIONS_NEED_MODE = 'Investigations run only while proactive mode is on, so no session was started.'
const TASK_ID = /^\d{9,12}\.\d{1,8}$/
const DESK_TEXT_MAX = 20000
const TASK_HELP = 'taskId is the Slack task id from the "[Slack task <id>]" message, like 1700000000.123456.'

const taskIdSchema = { taskId: { type: 'string', description: 'The Slack task this is for, from the "[Slack task <id>]" message.' } }
const sessionIdSchema = { sessionId: { type: 'string', description: 'A session id from find_sessions.' } }

/** `null` when absent; a sentence when present but not a task id. */
function optionalTask(v: unknown): string | null | { problem: string } {
  if (v === undefined || v === null) return null
  return typeof v === 'string' && TASK_ID.test(v) ? v : { problem: TASK_HELP }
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
  return found === null ? `Unknown session id: ${id.slice(0, 80)}` : { id: asSessionId(id), title: titleShown(found.title) }
}

interface SessionArgs { sessionId: string; taskId: string | null }

function parseSessionTask(a: Record<string, unknown>): SessionArgs | string {
  const sessionId = sessionOf(a)
  if (sessionId === null) return 'sessionId is required.'
  const task = optionalTask(a.taskId)
  return typeof task === 'object' && task !== null ? task.problem : { sessionId, taskId: task }
}

interface StartArgs { folderId: string; text: string; title: string | null; worktree: WorktreeCreateRequest | null; taskId: string | null; offerId: string | null; investigate: boolean }

const DRIVE = 'sessions.drive' as const
const QUIET_WHEN_MAX = 80
const START_TITLE_MAX = 80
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
  tool<SessionArgs & { text: string; fork: boolean; offerId: string | null }>({
    name: 'send_to_session', capability: DRIVE,
    description: 'Send a message to an existing session as the user would. With taskId, Apiary watches the session for that Slack task and tells you what it does.',
    inputSchema: { type: 'object', properties: { ...sessionIdSchema, text: { type: 'string' }, fork: { type: 'boolean', description: 'Send to a new copy of the session, leaving it as it is.' }, ...taskIdSchema, ...offerIdSchema }, required: ['sessionId', 'text'] },
    parse: (a) => {
      const base = parseSessionTask(a)
      // An offer's choice calls it `message`, so Regent sometimes does here too.
      const body = text(a.text ?? a.message, DESK_TEXT_MAX)
      if (typeof base === 'string') return base
      return body === null ? `text is 1 to ${String(DESK_TEXT_MAX)} characters.` : { ...base, text: body, fork: a.fork === true, offerId: offerIdOf(a) }
    },
    run: (a, call, deps) => withWrite(deps, call.residentId, { kind: 'sendToSession', sessionId: a.sessionId, message: a.text }, a.offerId, async (d) => {
      const s = known(a.sessionId, deps)
      if (typeof s === 'string') return fail(s)
      return sendToSession(d.drive, s, a, () => resumedNote(deps, s.id))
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
    description: 'Start a new session in a folder (from list_folders), optionally in a new worktree, with the request as its first message. With taskId, Apiary watches it for that Slack task. '
      + 'title: a short name for it (otherwise its first message names it, in every event and answer about it).',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string' }, text: { type: 'string' }, title: { type: 'string' }, ...taskIdSchema, ...offerIdSchema,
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
      const title = a.title === undefined || a.title === null ? null : text(a.title, START_TITLE_MAX)
      if (title === null && a.title !== undefined && a.title !== null) return `title is 1 to ${String(START_TITLE_MAX)} characters.`
      if (typeof worktree === 'string') return worktree
      if (typeof task === 'object' && task !== null) return task.problem
      if (a.investigate === true && task !== null) return 'An investigation is not tied to a Slack task: leave taskId out.'
      return { folderId, text: body, title, worktree, taskId: task, offerId: offerIdOf(a), investigate: a.investigate === true }
    },
    run: (a, call, deps) => withWrite(deps, call.residentId, { kind: 'startSession', folderId: a.folderId, message: a.text, investigate: a.investigate, ...optionalWorktree(a.worktree) }, a.offerId, async (d, slotId) => {
      if (a.investigate) {
        const control = deps.proactive?.() ?? null
        if (control === null) return fail(INVESTIGATIONS_NEED_MODE)
        return ok((await control.investigate({ folderId: a.folderId, message: a.text, worktree: a.worktree, slotId })).text)
      }
      const started = await d.drive.start(a.folderId, a.text, a.worktree, a.taskId, a.title)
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
  tool<SessionArgs & { quietWhen: string | null }>({
    name: 'watch_session', capability: DRIVE,
    description: 'Watch a session: Apiary tells you when each of its turns ends, with its final answer. With taskId you get it as "[Session event, task <id>, session <id>]" for that Slack task; without one, as "[Session event, session <id>]". '
      + 'quietWhen: the opening words of an answer that needs nothing from you (say "Relay check: all quiet"); a turn whose final answer starts with them is not reported. Calling it again replaces quietWhen.',
    inputSchema: { type: 'object', properties: { ...sessionIdSchema, ...taskIdSchema, quietWhen: { type: 'string' } }, required: ['sessionId'] },
    parse: (a) => {
      const base = parseSessionTask(a)
      if (typeof base === 'string') return base
      const quietWhen = a.quietWhen === undefined || a.quietWhen === null ? null : text(a.quietWhen, QUIET_WHEN_MAX)
      if (a.quietWhen !== undefined && a.quietWhen !== null && quietWhen === null) return `quietWhen is 1 to ${String(QUIET_WHEN_MAX)} characters.`
      return { ...base, quietWhen }
    },
    run: (a, _c, deps) => withDesk(deps, (d) => {
      const s = known(a.sessionId, deps)
      if (typeof s === 'string') return fail(s)
      d.drive.watch(s.id, a.taskId, a.quietWhen)
      return ok(`Watching ${s.title}${a.quietWhen === null ? '' : `; turns whose answer starts "${a.quietWhen}" are not reported`}.`)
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
  tool<{ taskId: string }>({
    name: 'offer_ant_login', capability: SLACK,
    description: 'Offer the owner, in the Slack task\'s thread, to sign in to Anthropic\'s `ant` CLI on this machine: for a session whose `ant` login ran out or that asks for `ant auth login`. '
      + 'Apiary words the offer and starts nothing until the owner replies `login ant` there; you never see the link or the code. When it worked you get an "[Apiary sign-in]" message.',
    inputSchema: { type: 'object', properties: taskIdSchema, required: ['taskId'] },
    parse: (a) => { const task = optionalTask(a.taskId); return typeof task === 'string' ? { taskId: task } : TASK_HELP },
    run: (a, call, deps) => notProactive(deps, call.residentId, a.taskId) ?? withDesk(deps, async (d) => ok(await d.slack.offerAntLogin(a.taskId)
      ? 'Offered in the thread. Apiary runs the sign-in when the owner replies, and tells you when it worked.'
      : 'Already offered in this thread within the last hour; nothing was posted. Wait for the owner\'s reply.')),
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
    description: 'The open Slack tasks, the sessions being watched, and your messages no session has taken in yet.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_a, _c, deps) => withDesk(deps, (d) => {
      const tasks = d.slack.openTasks()
      const watching = d.drive.watching()
      const unreceived = d.drive.unreceived()
      return ok([
        tasks.length === 0 ? 'No open tasks.' : `Open tasks:\n${tasks.join('\n')}`,
        watching.length === 0 ? 'No watched sessions.' : `Watched sessions:\n${watching.join('\n')}`,
        ...(unreceived.length === 0 ? [] : [`Messages not received:\n${unreceived.join('\n')}`]),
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
