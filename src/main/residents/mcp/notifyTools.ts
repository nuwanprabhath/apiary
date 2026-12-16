import type { Importance } from '@shared/domain/proactive'
import { isPersonsTurn } from '@shared/domain/residents'
import { errorMessage } from '@shared/errors'
import type { DeskControls } from './deskControl'
import { fail, ok, text, tool, type Tool, type ToolDeps, type ToolResult } from './toolKit'

const NOT_CONNECTED = 'Slack is not connected on this machine.'
const UNKNOWN_CALLER = 'This call could not be tied to a resident, so nothing was done.'
const NOTIFY_TEXT_MAX = 20000
export const NOTIFY_GAP_MS = 15 * 60_000
export const NOTIFY_DAY_MS = 24 * 60 * 60_000
export const NOTIFY_PER_DAY = 12
const IMPORTANCES: readonly Importance[] = ['minor', 'important', 'urgent']

/** In memory: a restart starts the count again. */
export class NotifyLimiter {
  private readonly posts = new Map<string, number[]>()
  constructor(private readonly now: () => number) {}

  /** A sentence saying which rule holds the post and when it could go, or null when it may. */
  refusal(residentId: string, importance: Importance): string | null {
    const at = this.now()
    const day = (this.posts.get(residentId) ?? []).filter((t) => at - t < NOTIFY_DAY_MS)
    this.posts.set(residentId, day)
    const first = day[0]
    if (first !== undefined && day.length >= NOTIFY_PER_DAY) {
      return `Daily limit of ${String(NOTIFY_PER_DAY)} new threads reached; the next could be posted at ${new Date(first + NOTIFY_DAY_MS).toISOString()}.`
    }
    const last = day.at(-1)
    if (importance !== 'urgent' && last !== undefined && at - last < NOTIFY_GAP_MS) {
      return `Only one new thread per 15 minutes (urgent ones are exempt); the next could be posted at ${new Date(last + NOTIFY_GAP_MS).toISOString()}.`
    }
    return null
  }

  /** Counts a post now; the returned function takes it back when the post failed. */
  take(residentId: string): () => void {
    const at = this.now()
    this.posts.set(residentId, [...(this.posts.get(residentId) ?? []), at])
    return () => {
      const mine = this.posts.get(residentId) ?? []
      const i = mine.indexOf(at)
      if (i >= 0) this.posts.set(residentId, [...mine.slice(0, i), ...mine.slice(i + 1)])
    }
  }
}

const limiter = new NotifyLimiter(() => Date.now())

interface NewThreadArgs { text: string; importance: Importance }

async function post(deps: ToolDeps, residentId: string, a: NewThreadArgs, desk: DeskControls): Promise<ToolResult> {
  if (deps.residents.kindOf(residentId) === null) return fail(UNKNOWN_CALLER)
  const persons = isPersonsTurn(deps.residents.currentOrigin(residentId))
  const control = deps.proactive?.() ?? null
  if (!persons) {
    const reaches = control === null ? a.importance === 'urgent' : control.reach(a.importance) === 'slack'
    if (!reaches) {
      const why = control === null ? 'Proactive mode is off, so only urgent notices are posted.' : `A ${a.importance} notice does not reach the owner on Slack for their current presence.`
      return fail(`${why} Nothing was posted.`)
    }
    const held = limiter.refusal(residentId, a.importance)
    if (held !== null) return fail(`${held} Nothing was posted.`)
  }
  const giveBack = persons ? () => {} : limiter.take(residentId)
  try {
    const id = await desk.slack.newThread(a.text, residentId)
    if (!persons) control?.logNotice(a.importance)
    return ok(`Started thread ${id}. Use slack_post with taskId ${id} for follow-ups; the owner's replies arrive as "[Slack task ${id}, reply]".`)
  } catch (e) {
    giveBack()
    return fail(errorMessage(e).slice(0, 300))
  }
}

/** Tools that reach the owner without an open Slack task. */
export const NOTIFY_TOOLS: Tool[] = [
  tool<NewThreadArgs>({
    name: 'slack_new_thread', capability: 'slack.post',
    description: 'Start a new top-level thread in the owner\'s Slack channel when no task is open and something needs them. '
      + 'The thread becomes a Slack task you own: their replies arrive as "[Slack task <id>, reply]" and slack_post accepts its id. '
      + 'Choose importance honestly (minor, important, urgent). In a turn the owner started it always posts; in any other turn it posts only when the importance reaches them on Slack for their current presence '
      + '(the same ladder as offers; with proactive mode off, only urgent), at most one per 15 minutes (urgent exempt) and 12 per day. '
      + 'Shadow mode does not hold it back: it talks to the owner, it does not act on the world.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, importance: { type: 'string', enum: [...IMPORTANCES] } }, required: ['text', 'importance'] },
    parse: (a) => {
      const body = text(a.text, NOTIFY_TEXT_MAX)
      const importance = IMPORTANCES.find((i) => i === a.importance)
      if (body === null) return `text is 1 to ${String(NOTIFY_TEXT_MAX)} characters.`
      return importance === undefined ? 'importance is minor, important or urgent.' : { text: body, importance }
    },
    run: async (a, call, deps) => {
      const desk = deps.desk?.() ?? null
      return desk === null ? fail(NOT_CONNECTED) : post(deps, call.residentId, a, desk)
    },
  }),
]
