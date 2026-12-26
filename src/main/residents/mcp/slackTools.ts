import { notProactive, withDesk } from './deskGuard'
import { ok, text, tool, type Tool } from './toolKit'

const TASK_ID = /^\d{9,12}\.\d{1,8}$/
export const DESK_TEXT_MAX = 20000
const TASK_HELP = 'taskId is the Slack task id from the "[Slack task <id>]" message, like 1700000000.123456.'

export const taskIdSchema = { taskId: { type: 'string', description: 'The Slack task this is for, from the "[Slack task <id>]" message.' } }

/** `null` when absent; a sentence when present but not a task id. */
export function optionalTask(v: unknown): string | null | { problem: string } {
  if (v === undefined || v === null) return null
  return typeof v === 'string' && TASK_ID.test(v) ? v : { problem: TASK_HELP }
}

const SLACK = 'slack.post' as const

/** The desk tools that write to the owner's Slack and list what is open. */
export const SLACK_TOOLS: Tool[] = [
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
