import {
  CLAUDE_EFFORTS, isEffortId, type ChatCommand, type ChatElicitation, type ChatElicitationField, type ChatModelInfo, type ChatPermissionRequest, type ChatState, type PlainDecision,
  type EffortId,
} from '@shared/domain/chat'
import { contextTokensOf } from '../transcript/claudeEntry'
import type { BackgroundTask } from '@shared/backgroundTasks'
import { answersProblem, ASK_USER_QUESTION } from '@shared/askQuestion'
import { isRecord } from '@shared/guards'
import { toMessage } from '../transcript/transcriptReader'

/**
 * Claude Code's stream-json protocol, as the VS Code extension's Agent SDK speaks it — measured
 * against `claude` 2.1.286, not taken from documentation:
 *
 * - We write one JSON object per line: `user` messages, and `control_request`s
 *   (`interrupt`, `set_permission_mode`, `set_model`).
 * - It writes one per line: `system` (`init` carries the model and permission mode), `stream_event`
 *   (the API's own streaming events, for text as it is written), whole `assistant`/`user` messages
 *   (with the same `uuid`s the session's JSONL gets), `control_request` `can_use_tool` (a permission
 *   prompt, answered with a `control_response`), `control_request` `elicitation` (an MCP server's
 *   form, 2.1.341, answered the same way), `control_cancel_request`, and `result` at the end of
 *   every turn.
 *
 * Everything here is pure; `claudeProcess.ts` owns the process.
 */

export type Line = Record<string, unknown>

/** At most this many streamed messages are kept; the transcript has long since read older ones. */
const MAX_LIVE = 200

/** A line from stdout as an object, or null. A login shell can print before `exec`, so non-JSON
 *  lines are expected and ignored rather than treated as a broken stream. */
export function parseLine(line: string): Line | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const value: unknown = JSON.parse(trimmed)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Line : null
  } catch {
    return null
  }
}

/**
 * Whether an `assistant` line is Claude Code itself refusing its login (expired, revoked, never signed in).
 * It answers a failed request with a `<synthetic>` message whose line names the kind of failure in `error`
 * (session files of 2.1.295 to 2.1.346: `authentication_failed`, `rate_limit`, `server_error`; the Agent SDK declares the
 * same field on the stream's line). A model's own words never carry it.
 */
export function isLoginRefusal(line: Line): boolean {
  return line.type === 'assistant' && line.error === 'authentication_failed'
}

export function userLine(text: string): Line {
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    session_id: '',
  }
}

/** A `user` line's text blocks, each trimmed; null for a line that is no user message. */
function userTextsOf(event: Line): string[] | null {
  const message = event.type === 'user' ? toMessage(event) : null
  return message === null ? null : message.blocks.flatMap((b) => (b.type === 'text' ? [b.text.trim()] : []))
}

/** A `user` line's text, trimmed, as `userLine` wrote it; null for a line that is no user message. */
function userTextOf(event: Line): string | null {
  return userTextsOf(event)?.join('\n').trim() ?? null
}

/**
 * The texts of messages of ours claude replays at the point it takes them in (`isReplay`, with
 * `--replay-user-messages`), one per message written; null for any other line. A message taken in
 * mid-turn is replayed alone (measured on 2.1.325 and 2.1.341). Lines that queued up while claude was
 * idle are taken in together, after the first, as one replay with a text block per line, each but the
 * last ending in a newline (measured on 2.1.341; Regent's check-backs on 2.1.351).
 */
export function replayedTextsOf(event: Line): string[] | null {
  return event.isReplay === true && (event.parent_tool_use_id ?? null) === null ? userTextsOf(event) : null
}

export function controlLine(requestId: string, request: Line): Line {
  return { type: 'control_request', request_id: requestId, request }
}

/** What a permission prompt carried that the reply needs back, but the renderer does not. */
export interface PendingPermission {
  toolName: string
  input: unknown
  suggestions: unknown[]
}

/** What Claude is told when a tool is refused: the user's reason, or a plain refusal for none. */
function denyMessage(reason: string | undefined): string {
  const trimmed = reason?.trim() ?? ''
  return trimmed === '' ? 'The user declined this.' : trimmed
}

/** The reply to a permission prompt. Throws for an allow of AskUserQuestion that answers nothing
 *  Claude asked: that tool's allow *is* the answer, and the renderer cannot add other input to a call. */
export function permissionReply(requestId: string, decision: PlainDecision, pending: PendingPermission): Line {
  let updatedInput = pending.input
  if (decision.behavior === 'allow' && pending.toolName === ASK_USER_QUESTION) {
    const problem = answersProblem(pending.input, decision.answers)
    if (problem !== null) throw new Error(problem)
    updatedInput = { ...(pending.input as object), answers: decision.answers }
  }
  const response = decision.behavior === 'allow'
    ? {
        behavior: 'allow',
        updatedInput,
        ...(decision.always === true && pending.suggestions.length > 0 ? { updatedPermissions: pending.suggestions } : {}),
      }
    : { behavior: 'deny', message: denyMessage(decision.message) }
  return { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } }
}

/** The permission prompt in a `can_use_tool` request, or null for any other control request. */
export function permissionRequestOf(event: Line): { request: ChatPermissionRequest; pending: PendingPermission } | null {
  if (event.type !== 'control_request' || typeof event.request_id !== 'string') return null
  const req = event.request as Line | undefined
  if (req?.subtype !== 'can_use_tool') return null
  const suggestions = Array.isArray(req.permission_suggestions) ? req.permission_suggestions as unknown[] : []
  return {
    request: {
      requestId: event.request_id,
      toolName: typeof req.tool_name === 'string' ? req.tool_name : 'tool',
      description: typeof req.description === 'string' ? req.description : '',
      input: req.input,
      canAlwaysAllow: suggestions.length > 0,
    },
    pending: { toolName: typeof req.tool_name === 'string' ? req.tool_name : 'tool', input: req.input, suggestions },
  }
}

/** A permission prompt less what would change the chat's mode: "Always allow" sends back whatever was suggested. */
export function withoutModeChange(event: Line): Line {
  const request = event.request as Line | undefined
  if (request?.subtype !== 'can_use_tool' || !Array.isArray(request.permission_suggestions)) return event
  const kept = (request.permission_suggestions as unknown[]).filter((s) => !(isRecord(s) && s.type === 'setMode'))
  return { ...event, request: { ...request, permission_suggestions: kept } }
}

/** A schema property's starting value as text: its `default`, or '' for none. */
function fieldDefault(value: unknown): string {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * An MCP server's form, from a `control_request` `elicitation` in form mode (claude 2.1.341:
 * `mcp_server_name`, `message`, `requested_schema`, `property_order`), or null for any other line.
 * Every property becomes a text field, in `property_order` and then the schema's own order.
 */
export function elicitationRequestOf(event: Line): ChatElicitation | null {
  if (event.type !== 'control_request' || typeof event.request_id !== 'string') return null
  const req = event.request as Line | undefined
  if (req?.subtype !== 'elicitation' || (req.mode !== undefined && req.mode !== 'form')) return null
  const schema = req.requested_schema as Line | undefined
  const properties = (schema?.properties !== null && typeof schema?.properties === 'object' ? schema.properties : {}) as Record<string, Line | undefined>
  const named = Array.isArray(req.property_order) ? req.property_order.filter((n): n is string => typeof n === 'string' && Object.hasOwn(properties, n)) : []
  const order = [...new Set([...named, ...Object.keys(properties)])]
  const fields = order.map((name): ChatElicitationField => {
    const p = properties[name]
    return { name, title: typeof p?.title === 'string' && p.title !== '' ? p.title : name, default: fieldDefault(p?.default) }
  })
  return {
    requestId: event.request_id,
    serverName: typeof req.mcp_server_name === 'string' ? req.mcp_server_name : 'an MCP server',
    message: typeof req.message === 'string' ? req.message : '',
    fields,
  }
}

/** The answer to an elicitation, as claude 2.1.341 reads it: `{ action, content }` inside a `control_response`. */
export function elicitationReply(requestId: string, action: 'accept' | 'decline', content?: Record<string, string>): Line {
  const response = action === 'accept' ? { action, content: content ?? {} } : { action }
  return { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } }
}

/** claude's slash commands, from its answer to `initialize` (`response.commands`). */
export function commandsOf(response: unknown): ChatCommand[] | null {
  const commands = (response as { commands?: unknown } | null)?.commands
  if (!Array.isArray(commands)) return null
  return commands.flatMap((c: unknown): ChatCommand[] => {
    if (c === null || typeof c !== 'object') return []
    const r = c as Record<string, unknown>
    if (typeof r.name !== 'string' || r.name === '') return []
    return [{
      name: r.name,
      description: typeof r.description === 'string' ? r.description : '',
      argumentHint: typeof r.argumentHint === 'string' ? r.argumentHint : '',
    }]
  })
}

/** claude's model list, from its answer to `initialize` (`response.models`). */
export function modelsOf(response: unknown): ChatModelInfo[] | null {
  const models = (response as { models?: unknown } | null)?.models
  if (!Array.isArray(models)) return null
  return models.flatMap((m: unknown): ChatModelInfo[] => {
    if (m === null || typeof m !== 'object') return []
    const r = m as Record<string, unknown>
    if (typeof r.value !== 'string' || typeof r.displayName !== 'string') return []
    const levels: unknown[] = Array.isArray(r.supportedEffortLevels) ? r.supportedEffortLevels : []
    return [{
      value: r.value,
      displayName: r.displayName,
      description: typeof r.description === 'string' ? r.description : '',
      ...(typeof r.resolvedModel === 'string' ? { resolvedModel: r.resolvedModel } : {}),
      efforts: CLAUDE_EFFORTS.filter((e) => levels.includes(e.id)),
    }]
  })
}

/**
 * What is really in effect, from claude's answer to `get_settings`: `applied.model` is the model
 * the session runs (a resumed session keeps the one it last used, whatever settings.json says),
 * and the effort is `applied.effort`, else the effective `effortLevel`.
 */
export function appliedOf(response: unknown): { model: string | null; effort: EffortId | null } {
  const r = (response ?? {}) as { applied?: { model?: unknown; effort?: unknown }; effective?: { effortLevel?: unknown } }
  const model = typeof r.applied?.model === 'string' ? r.applied.model : null
  const effort = isEffortId(r.applied?.effort) ? r.applied.effort : isEffortId(r.effective?.effortLevel) ? r.effective.effortLevel : null
  return { model, effort }
}

function windowOf(result: Line): number | null {
  const usage = result.modelUsage as Record<string, { contextWindow?: unknown }> | undefined
  if (usage === undefined) return null
  const windows = Object.values(usage).map((u) => u.contextWindow).filter((w): w is number => typeof w === 'number')
  return windows.length > 0 ? Math.max(...windows) : null
}

const NOT_THINKING = { thinking: false, thinkingSince: null, thinkingTokens: null } as const

/**
 * A `result` that ends no turn: on a resume with a background command the last run left unfinished,
 * claude clears that command's notice before it reads anything sent, and prints a `result` for it
 * with no model call (`origin.kind` "task-notification", `num_turns` 0; measured on 2.1.355).
 */
export function isNoticeResult(event: Line): boolean {
  return event.type === 'result' && event.num_turns === 0 && isRecord(event.origin) && event.origin.kind === 'task-notification'
}

/**
 * Busy, from the first sign of a turn. Not every turn is one we started: when a background task
 * finishes, claude tells Claude and a turn starts on its own, with nothing sent.
 */
function working(state: ChatState, now: number): ChatState {
  if (state.status === 'busy' || state.status === 'exited') return state
  return { ...state, status: 'busy', turnStartedAt: state.turnStartedAt ?? now, promptSuggestion: null }
}

/**
 * A `prompt_suggestion`'s text (`{ type, suggestion, uuid, session_id }`, 2.1.334, after the second
 * turn on), as one line the message box can show; null for none, or for a slash command or shell
 * escape, which Tab must never fill in for you (the VS Code extension drops those too).
 */
export function promptSuggestionOf(event: Line): string | null {
  if (typeof event.suggestion !== 'string') return null
  const text = event.suggestion.replace(/\s+/g, ' ').trim()
  return text === '' || /^[/!]/.test(text) ? null : text
}

/**
 * claude's list (`{ task_id, task_type: 'local_bash' | 'local_agent' | …, description }`, 2.1.286).
 * It does not say when a task started, so a task is stamped when the list first names it, and keeps
 * that stamp while it stays listed. The command is not in it; the session file fills it in.
 */
export function backgroundTasksOf(tasks: unknown[], previous: BackgroundTask[] | null, now: number): BackgroundTask[] {
  return tasks.flatMap((t: unknown): BackgroundTask[] => {
    if (t === null || typeof t !== 'object') return []
    const r = t as Record<string, unknown>
    if (typeof r.task_id !== 'string') return []
    const seen = previous?.find((p) => p.taskId === r.task_id)
    return [{
      taskId: r.task_id,
      description: typeof r.description === 'string' ? r.description : '',
      kind: typeof r.task_type === 'string' && r.task_type.includes('agent') ? 'agent' : 'shell',
      command: seen?.command ?? null,
      startedAtMs: seen?.startedAtMs ?? now,
    }]
  })
}

const ENDED_STATUSES = new Set(['completed', 'failed', 'killed', 'stopped'])

function taskEnded(event: Line): boolean {
  if (event.subtype === 'task_notification') return true
  if (event.subtype !== 'task_updated') return false
  const patch = event.patch as Line | undefined
  return typeof patch?.status === 'string' && ENDED_STATUSES.has(patch.status)
}

/** What claude's answer to `get_context_usage` says: tokens in context, and the window's size. */
export function contextUsageOf(response: unknown): { used: number; window: number } | null {
  const r = (response ?? {}) as { totalTokens?: unknown; maxTokens?: unknown }
  if (typeof r.totalTokens !== 'number' || typeof r.maxTokens !== 'number' || r.maxTokens <= 0) return null
  return { used: r.totalTokens, window: r.maxTokens }
}

/** What a local command printed (`set_model` answers "Set model to …" this way, 2.1.353), which is nobody's message. */
const isLocalOutput = (texts: readonly string[]): boolean =>
  texts.length > 0 && texts.every((t) => /^<local-command-(?:stdout|stderr)>/.test(t.trim()))

/** The next state after one line of `claude`'s output. Unknown lines leave it as it was. */
export function reduce(state: ChatState, event: Line, now: number = Date.now()): ChatState {
  switch (event.type) {
    case 'prompt_suggestion':
      return state.status === 'busy' ? state : { ...state, promptSuggestion: promptSuggestionOf(event) }
    case 'system':
      // Claude's own running estimate while it thinks (the thinking text itself is not sent).
      if (event.subtype === 'thinking_tokens' && state.streaming?.thinking === true && typeof event.estimated_tokens === 'number') {
        return { ...state, streaming: { ...state.streaming, thinkingTokens: event.estimated_tokens } }
      }
      if (event.subtype === 'background_tasks_changed' && Array.isArray(event.tasks)) {
        return { ...state, backgroundTasks: backgroundTasksOf(event.tasks, state.backgroundTasks, now) }
      }
      // Each run's end, as `task_updated` (status completed, failed or killed) and `task_notification`
      // say it (2.1.334); claude's own list keeps an agent it moved to the background itself after it ends.
      if (state.backgroundTasks !== null && typeof event.task_id === 'string' && taskEnded(event)) {
        return { ...state, backgroundTasks: state.backgroundTasks.filter((t) => t.taskId !== event.task_id) }
      }
      if (event.subtype === 'init') {
        return {
          ...state,
          model: typeof event.model === 'string' ? event.model : state.model,
          permissionMode: typeof event.permissionMode === 'string' ? event.permissionMode : state.permissionMode,
        }
      }
      return state
    case 'stream_event': {
      const e = event.event as Line | undefined
      // Subagents stream too; only the main conversation's own reply is shown as it is written.
      if (e === undefined || event.parent_tool_use_id) return state
      if (e.type === 'message_start') return { ...working(state, now), streaming: { text: '', ...NOT_THINKING } }
      if (e.type === 'content_block_start') {
        const block = e.content_block as Line | undefined
        const text = state.streaming?.text ?? ''
        return {
          ...state,
          streaming: block?.type === 'thinking'
            ? { text, thinking: true, thinkingSince: now, thinkingTokens: null }
            : { ...(state.streaming ?? NOT_THINKING), text, thinking: false },
        }
      }
      if (e.type === 'content_block_delta') {
        const delta = e.delta as Line | undefined
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          return { ...state, streaming: { ...(state.streaming ?? NOT_THINKING), text: (state.streaming?.text ?? '') + delta.text, thinking: false } }
        }
      }
      return state
    }
    case 'assistant':
    case 'user': {
      // A subagent's own messages (its tool calls, their results, its report) arrive here too,
      // marked only by parent_tool_use_id (measured on 2.1.288). They go to the subagent's file,
      // never this session's, so shown here they appeared as Claude's own words and then vanished.
      if (event.parent_tool_use_id) return state
      const message = toMessage(event)
      if (message === null || message.uuid === '' || state.live.some((m) => m.uuid === message.uuid)) return state
      const live = [...state.live, message].slice(-MAX_LIVE)
      if (event.type === 'user') {
        // A message we sent, now read: claude replays it (`isReplay`) at the point it took it in.
        // One that comes back without the flag is still ours when its text is a queued one's.
        // Lines claude took in together come back as one message, a text block for each.
        const texts = [userTextOf(event) ?? '', ...(userTextsOf(event) ?? [])].filter((t) => t !== '')
        const taken = new Set<number>()
        for (const t of texts) {
          const at = state.queued.findIndex((q, i) => !taken.has(i) && q.text.trim() === t)
          if (at >= 0) taken.add(at)
        }
        // A model change comes back as a replay too, with no turn behind it and so no `result` to end one.
        if (taken.size === 0 && (event.isReplay !== true || isLocalOutput(texts))) return { ...state, live }
        return { ...working(state, now), live, queued: state.queued.filter((_, i) => !taken.has(i)) }
      }
      // A whole block has arrived, so what was being streamed for it is now in `live`. A thinking
      // block keeps how long it took, which the session file never records.
      const used = contextTokensOf(event.message)
      const since = state.streaming?.thinkingSince ?? null
      const thoughts = message.blocks.some((b) => b.type === 'thinking') && since !== null
        ? { ...state.thoughts, [message.uuid]: { seconds: Math.max(1, Math.round((now - since) / 1000)), tokens: state.streaming?.thinkingTokens ?? null } }
        : state.thoughts
      return { ...working(state, now), live, thoughts, streaming: null, contextUsed: used ?? state.contextUsed }
    }
    case 'control_request': {
      const form = elicitationRequestOf(event)
      if (form !== null) {
        return state.elicitations.some((e) => e.requestId === form.requestId) ? state : { ...state, elicitations: [...state.elicitations, form] }
      }
      const prompt = permissionRequestOf(event)
      if (prompt === null || state.permissions.some((p) => p.requestId === prompt.request.requestId)) return state
      return { ...state, permissions: [...state.permissions, prompt.request] }
    }
    case 'control_cancel_request':
      return {
        ...state,
        permissions: state.permissions.filter((p) => p.requestId !== event.request_id),
        elicitations: state.elicitations.filter((e) => e.requestId !== event.request_id),
      }
    case 'result': {
      // A local command (`/context`) is never replayed, so the turn that answered it drops it here.
      const queued = state.queued.filter((q) => !q.text.startsWith('/'))
      const startedAt = state.turnStartedAt
      return {
        ...state,
        status: state.status === 'exited' ? 'exited' : 'idle',
        streaming: null,
        turnStartedAt: null,
        permissions: [],
        elicitations: [],
        queued,
        contextWindow: windowOf(event) ?? state.contextWindow,
        lastTurn: {
          durationMs: typeof event.duration_ms === 'number' ? event.duration_ms : startedAt !== null ? now - startedAt : 0,
          endedAt: now,
        },
      }
    }
    default:
      return state
  }
}
