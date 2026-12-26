/** What `agy acp` sends, as the events and transcript messages Apiary draws. Pure: it starts nothing. */
import { isChatEffort, type ChatDecision, type ChatModelInfo, type ChatPermissionMode, type ChatPermissionRequest, type ChatStopReason } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { TranscriptBlock } from '@shared/domain/transcript'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { log } from '../../log/logger'
import { PLAN_ID_PREFIX } from '../journal/lost'

/** agy's mode ids for Apiary's permission modes. */
export const AGY_MODES: Record<ChatPermissionMode, string> = { manual: 'default', acceptEdits: 'accept-edits', auto: 'auto', plan: 'plan' }
const APIARY_MODES = new Map(Object.entries(AGY_MODES).map(([mine, theirs]) => [theirs, mine as ChatPermissionMode]))


export const agyString = (v: unknown): string => (typeof v === 'string' ? v : '')
const objectsOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])
const contentText = (content: unknown): string => (isRecord(content) ? agyString(content.text) : '')

const parsed = (v: unknown): unknown => {
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v) as unknown
  } catch {
    return v
  }
}

/** A tool call under the name and fields the timeline draws Claude's by. */
function translateTool(call: Record<string, unknown>): { name: string; input: unknown } {
  const given = call.args ?? call.rawInput
  const args = isRecord(given) ? given : {}
  const diff = objectsOf(call.content).find((c) => c.type === 'diff')
  switch (call.name) {
    case 'run_command':
      return { name: 'Bash', input: { command: agyString(args.CommandLine), ...(typeof args.toolSummary === 'string' && { description: args.toolSummary }) } }
    case 'read_file':
      return { name: 'Read', input: { file_path: agyString(args.Path) } }
    case 'write_file':
      return { name: 'Write', input: { file_path: agyString(args.Path), content: agyString(args.Content) } }
    case 'edit_file':
      // The diff beside it holds the whole file twice, so only its path is used.
      return { name: 'Edit', input: { file_path: agyString(args.Path) || agyString(diff?.path), old_string: agyString(args.Target), new_string: agyString(args.Replacement) } }
    case 'call_mcp_tool':
      return { name: `mcp__${agyString(args.ServerName)}__${agyString(args.ToolName)}`, input: parsed(args.Arguments) ?? {} }
    default: {
      const input = diff === undefined ? args : { ...args, file_path: agyString(diff.path), old_string: agyString(diff.oldText), new_string: agyString(diff.newText) }
      return { name: agyString(call.name) || agyString(call.title) || 'tool', input }
    }
  }
}

const EXIT_LINE = /^Command exited with code -?\d+\.?$/

/** `rawOutput` is a string, or `{ output, exit_code }` for a command; else the call's text content. */
function outputOf(call: Record<string, unknown>): { content: string; failedExit: boolean } {
  const raw = call.rawOutput
  if (typeof raw === 'string') return { content: raw.replaceAll('\r\n', '\n'), failedExit: false }
  if (isRecord(raw) && typeof raw.output === 'string') {
    const content = raw.output.replaceAll('\r\n', '\n').split('\n').filter((line) => !EXIT_LINE.test(line)).join('\n').trimEnd()
    return { content, failedExit: typeof raw.exit_code === 'number' && raw.exit_code !== 0 }
  }
  return { content: objectsOf(call.content).map((c) => contentText(c.content)).join('\n'), failedExit: false }
}

const FINISHED = new Set(['completed', 'failed'])

interface Tool { call: Record<string, unknown>; finished: boolean }

export interface AcpUpdatesDeps {
  /** A load: user messages are agy's only record of them, and no message has a time. */
  replay: boolean
  newId: () => string
  now: () => number
}

/** Turns `session/update` payloads into events, holding the message being streamed and each tool call. */
export class AcpUpdates {
  private speaking: { role: 'user' | 'assistant'; messageId: string; text: string } | null = null
  private thought = ''
  private plan: Record<string, unknown>[] | null = null
  private title: string | null = null
  private readonly tools = new Map<string, Tool>()
  private readonly unknown = new Set<string>()

  constructor(private readonly deps: AcpUpdatesDeps) {}

  get toolRunning(): boolean {
    return [...this.tools.values()].some((t) => !t.finished)
  }

  /** The title agy gave since the last call. */
  takeTitle(): string | null {
    const title = this.title
    this.title = null
    return title
  }

  private message(role: 'user' | 'assistant', blocks: TranscriptBlock[], uuid = this.deps.newId()): NormalizedChatEvent {
    return { type: 'message', message: { uuid, role, timestampMs: this.deps.replay ? null : this.deps.now(), isSidechain: false, blocks } }
  }

  /** Ends the message being streamed. A thought with no reply after it waits for the next one. */
  private say(): NormalizedChatEvent[] {
    const spoken = this.speaking
    this.speaking = null
    if (spoken === null) return []
    return [this.message(spoken.role, [...this.takeThought(spoken.role), { type: 'text', text: spoken.text }])]
  }

  private takeThought(role: 'user' | 'assistant'): TranscriptBlock[] {
    if (role !== 'assistant' || this.thought === '') return []
    const thinking = this.thought
    this.thought = ''
    return [{ type: 'thinking', text: thinking }]
  }

  private chunk(role: 'user' | 'assistant', update: Record<string, unknown>): NormalizedChatEvent[] {
    const messageId = agyString(update.messageId)
    const same = this.speaking?.role === role && this.speaking.messageId === messageId
    const done = same ? [] : this.say()
    const piece = contentText(update.content)
    this.speaking ??= { role, messageId, text: '' }
    this.speaking.text += piece
    return role === 'assistant' && !this.deps.replay ? [...done, { type: 'text-delta', text: piece }] : done
  }

  private tool(update: Record<string, unknown>): NormalizedChatEvent[] {
    const id = agyString(update.toolCallId)
    if (id === '') return []
    const before = this.tools.get(id)
    const call = { ...before?.call, ...update }
    const finished = FINISHED.has(agyString(call.status))
    const events = this.say()
    const { name, input } = translateTool(call)
    events.push(this.message('assistant', [...this.takeThought('assistant'), { type: 'tool_use', id, name, input }], `${id}:use`))
    if (finished && before?.finished !== true) {
      const out = outputOf(call)
      const isError = call.status === 'failed' || out.failedExit
      events.push(this.message('user', [{ type: 'tool_result', toolUseId: id, content: out.content, isError }], `${id}:result`))
    }
    this.tools.set(id, { call, finished })
    return events
  }

  update(update: unknown): NormalizedChatEvent[] {
    if (!isRecord(update)) return []
    switch (update.sessionUpdate) {
      case 'user_message_chunk':
        return this.deps.replay ? this.chunk('user', update) : []
      case 'agent_message_chunk':
        return this.chunk('assistant', update)
      case 'agent_thought_chunk': {
        const done = this.say()
        this.thought += contentText(update.content)
        return [...done, { type: 'thinking-delta', at: this.deps.now() }]
      }
      case 'tool_call':
      case 'tool_call_update':
        return this.tool(update)
      case 'plan':
        this.plan = objectsOf(update.entries)
        return []
      case 'available_commands_update':
        return [{ type: 'commands', commands: objectsOf(update.availableCommands).map((c) => ({ name: agyString(c.name), description: agyString(c.description), argumentHint: '' })) }]
      case 'current_mode_update': {
        const mode = APIARY_MODES.get(agyString(update.currentModeId))
        return mode === undefined ? [] : [{ type: 'options', permissionMode: mode }]
      }
      case 'config_option_update':
        return configEvents(update.configOptions)
      case 'session_info_update':
        if (typeof update.title === 'string' && update.title !== '') this.title = update.title
        return []
      case 'usage_update':
        return typeof update.used === 'number' && typeof update.size === 'number' ? [{ type: 'context', used: update.used, window: update.size }] : []
      default:
        this.ignore(agyString(update.sessionUpdate))
        return []
    }
  }

  private ignore(kind: string): void {
    if (this.unknown.has(kind)) return
    this.unknown.add(kind)
    log.info('chat', 'ignored a kind of update from agy', { kind })
  }

  /** The turn (or the replay) is over: what was streaming, then the plan. */
  flush(): NormalizedChatEvent[] {
    const events = this.say()
    if (this.thought !== '') events.push(this.message('assistant', this.takeThought('assistant')))
    const plan = this.plan
    this.plan = null
    if (plan !== null && plan.length > 0) {
      const list = plan.map((e) => `- [${e.status === 'completed' ? 'x' : ' '}] ${agyString(e.content)}`).join('\n')
      events.push(this.message('assistant', [{ type: 'text', text: list }], `${PLAN_ID_PREFIX}${this.deps.newId()}`))
    }
    return events
  }
}

/** The `options` event of `configOptions`; none when there are none. */
export function configEvents(configOptions: unknown): NormalizedChatEvent[] {
  const byId = new Map(objectsOf(configOptions).map((o) => [agyString(o.id), o]))
  if (byId.size === 0) return []
  const effortOption = byId.get('thought_level')
  const efforts = objectsOf(effortOption?.options).map((o) => o.value).filter(isChatEffort)
  const models: ChatModelInfo[] = objectsOf(byId.get('model')?.options)
    .map((o) => ({ value: agyString(o.value), displayName: agyString(o.name) || agyString(o.value), description: '', efforts }))
  const effort = effortOption?.currentValue
  const mode = APIARY_MODES.get(agyString(byId.get('mode')?.currentValue))
  const model = byId.get('model')?.currentValue
  return [{
    type: 'options',
    ...(typeof model === 'string' && { model, models }),
    ...(isChatEffort(effort) && { effort }),
    ...(mode !== undefined && { permissionMode: mode }),
  }]
}

/** `denied`: this turn's last card was denied and no text followed. */
export function stopReasonOf(result: unknown, denied: boolean): ChatStopReason {
  switch (isRecord(result) ? result.stopReason : undefined) {
    case 'cancelled': return 'interrupted'
    case 'max_tokens':
    case 'max_turn_requests': return 'length'
    case 'refusal': return 'refused'
    default: return denied ? 'denied' : 'done'
  }
}

const NAMES_A_LIMIT = /quota|rate.?limit|limit (reached|exceeded)|exhausted|\b429\b/i

export function errorEnd(error: unknown): { reason: ChatStopReason; error: string } {
  const message = errorMessage(error)
  return { reason: NAMES_A_LIMIT.test(message) ? 'quota' : 'failed', error: message }
}

function optionKinds(params: unknown): Map<string, string> {
  return new Map(objectsOf(isRecord(params) ? params.options : null).map((o) => [agyString(o.kind), agyString(o.optionId)]))
}

export function agyPermissionRequest(params: unknown, requestId: string): ChatPermissionRequest {
  const call = isRecord(params) && isRecord(params.toolCall) ? params.toolCall : {}
  const { name, input } = translateTool(call)
  const args = isRecord(call.args) ? call.args : {}
  return {
    requestId,
    toolName: name,
    description: agyString(args.toolSummary) || agyString(call.title),
    input,
    canAlwaysAllow: optionKinds(params).has('allow_always'),
  }
}

/** The option a button stands for, never a wider one; null when agy offered none for it. */
export function optionIdFor(params: unknown, decision: ChatDecision): string | null {
  const kinds = optionKinds(params)
  if (decision.behavior === 'deny') return kinds.get('reject_once') ?? null
  return (decision.always === true ? kinds.get('allow_always') : undefined) ?? kinds.get('allow_once') ?? null
}
