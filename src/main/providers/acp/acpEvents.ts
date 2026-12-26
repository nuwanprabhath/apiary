/** What an ACP agent sends, as the events and transcript messages Apiary draws. Pure: it starts nothing. */
import {
  isChatPermissionMode, isEffortId, type ChatEffort, type ChatModelInfo, type ChatPermissionMode, type ChatPermissionRequest, type ChatRetry, type ChatStopReason,
  type PermissionOption, type PermissionOptionKind,
  type PlainDecision, type TurnEnd,
} from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { TranscriptBlock } from '@shared/domain/transcript'
import { isRecord } from '@shared/guards'
import { log } from '../../log/logger'
import { PLAN_ID_PREFIX } from '../journal/lost'
import { acpRecords, acpString, contentText } from './acpGuards'
import type { AcpDialect, AcpReader, AcpReaderDeps } from './dialect'

/** A tool call of the agent's, in the names and fields the timeline draws. */
export interface AcpTools {
  shown(call: Record<string, unknown>): { name: string; input: unknown }
  output(call: Record<string, unknown>): { content: string; failedExit: boolean }
  /** What the agent says the call is for; '' when it does not. */
  summary(call: Record<string, unknown>): string
}

/** Failures an agent tells as text of its own, in the middle of its answer. */
export interface AcpNotices {
  /** Where a notice begins in `before + piece`, when `piece` starts one after other words; null when it does not. */
  startsAt(before: string, piece: string): number | null
  /** Also true of text that has only begun, and may yet turn out to be a notice. */
  isOnly(text: string): boolean
  /** How the turn failed, by its last words. `alone`: it is over, and has nothing else in it. */
  failure(text: string, noticeAt: number | null, alone: boolean, now: number): TurnEnd | null
}

/** What this reader has to know of the agent. */
export interface AcpWords extends Pick<AcpDialect, 'id' | 'modes' | 'effortOption'> {
  tools: AcpTools
  notices: AcpNotices
  /** Said when a turn ended with nothing to show and something the agent sent was dropped. */
  unreadableNote(version: string | null): string
}

const modeOf = ({ modes }: Pick<AcpWords, 'modes'>, theirs: unknown): ChatPermissionMode | undefined =>
  Object.entries(modes).map(([mine, id]) => ({ mine, id })).flatMap(({ mine, id }) => (id === theirs && isChatPermissionMode(mine) ? [mine] : []))[0]

const FINISHED = new Set(['completed', 'failed'])
const STOP_REASONS = new Set(['end_turn', 'cancelled', 'max_tokens', 'max_turn_requests', 'refusal'])

interface Tool { call: Record<string, unknown>; finished: boolean }

/** What a failure told in words takes the place of; a cut-off or a stop says more than it does. */
const FAILURE_WINS: readonly TurnEnd['reason'][] = ['done', 'denied', 'refused']

/** Turns `session/update` payloads into events, holding the message being streamed and each tool call. */
export class AcpUpdates implements AcpReader {
  /** `shown`: how much of the text has been streamed. `noticeAt`: where a notice of the agent's begins in it. */
  private speaking: { role: 'user' | 'assistant'; messageId: string; text: string; shown: number; noticeAt: number | null } | null = null
  /** A message or a tool call was handed on. */
  private spoke = false
  private thought = ''
  private plan: Record<string, unknown>[] | null = null
  private title: string | null = null
  private readonly tools = new Map<string, Tool>()
  private readonly unknown = new Set<string>()

  constructor(private readonly deps: AcpReaderDeps, private readonly words: AcpWords) {}

  readonly retry: ChatRetry | null = null

  takeNotes(): string[] { return [] }

  get toolRunning(): boolean {
    return [...this.tools.values()].some((t) => !t.finished)
  }

  /** Something the agent sent was dropped, and nothing it said was shown. */
  get unreadable(): boolean {
    return this.unknown.size > 0 && !this.spoke && this.thought === '' && this.plan === null && (this.speaking?.text ?? '').trim() === ''
  }

  /** The agent's last words, before `flush` ends them. `alone`: the turn has nothing else in it. */
  get lastWords(): { text: string; noticeAt: number | null; alone: boolean } | null {
    return this.speaking?.role === 'assistant' ? { text: this.speaking.text, noticeAt: this.speaking.noticeAt, alone: !this.spoke } : null
  }

  takeTitle(): string | null {
    const title = this.title
    this.title = null
    return title
  }

  private message(role: 'user' | 'assistant', blocks: TranscriptBlock[], uuid = this.deps.newId()): NormalizedChatEvent {
    this.spoke = true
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
    if (!isRecord(update.content) || typeof update.content.text !== 'string') {
      this.ignore(`${acpString(update.sessionUpdate)} without text`)
      return []
    }
    const messageId = acpString(update.messageId)
    const same = this.speaking?.role === role && this.speaking.messageId === messageId
    const done = same ? [] : this.say()
    const piece = update.content.text
    const speaking = this.speaking ??= { role, messageId, text: '', shown: 0, noticeAt: null }
    speaking.noticeAt = this.words.notices.startsAt(speaking.text, piece) ?? speaking.noticeAt
    speaking.text += piece
    if (role !== 'assistant' || this.deps.replay) return done
    // Held back while it may be the agent's own failure: a handover note counts as taken once a reply streams.
    if (speaking.shown === 0 && this.words.notices.isOnly(speaking.text)) return done
    const text = speaking.text.slice(speaking.shown)
    speaking.shown = speaking.text.length
    return [...done, { type: 'text-delta', text }]
  }

  private tool(update: Record<string, unknown>): NormalizedChatEvent[] {
    const id = acpString(update.toolCallId)
    if (id === '') { this.ignore('tool call without an id'); return [] }
    const before = this.tools.get(id)
    const call = { ...before?.call, ...update }
    const finished = FINISHED.has(acpString(call.status))
    const events = this.say()
    const { name, input } = this.words.tools.shown(call)
    events.push(this.message('assistant', [...this.takeThought('assistant'), { type: 'tool_use', id, name, input }], `${id}:use`))
    if (finished && before?.finished !== true) {
      const out = this.words.tools.output(call)
      const isError = call.status === 'failed' || out.failedExit
      events.push(this.message('user', [{ type: 'tool_result', toolUseId: id, content: out.content, isError }], `${id}:result`))
    }
    this.tools.set(id, { call, finished })
    return events
  }

  hear(params: Record<string, unknown>): NormalizedChatEvent[] {
    return this.update(params.update)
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
        this.plan = acpRecords(update.entries)
        return []
      case 'available_commands_update':
        return [{ type: 'commands', commands: acpRecords(update.availableCommands).map((c) => ({ name: acpString(c.name), description: acpString(c.description), argumentHint: '' })) }]
      case 'current_mode_update': {
        const mode = modeOf(this.words, update.currentModeId)
        return mode === undefined ? [] : [{ type: 'options', permissionMode: mode }]
      }
      case 'config_option_update':
        return configEvents(update.configOptions, this.words)
      case 'session_info_update':
        if (typeof update.title === 'string' && update.title !== '') this.title = update.title
        return []
      case 'usage_update':
        return typeof update.used === 'number' && typeof update.size === 'number' ? [{ type: 'context', used: update.used, window: update.size }] : []
      default:
        this.ignore(acpString(update.sessionUpdate))
        return []
    }
  }

  /** A stop reason Apiary does not know still ends the turn, but is told apart from an answer. */
  noteStop(result: unknown): void {
    const reason = isRecord(result) ? acpString(result.stopReason) : ''
    if (!STOP_REASONS.has(reason)) this.ignore(`stop reason "${reason}"`)
  }

  private ignore(kind: string): void {
    if (this.unknown.has(kind)) return
    this.unknown.add(kind)
    log.info('chat', 'ignored a kind of update from an agent', { provider: this.words.id, kind })
  }

  /** `ended`: the turn is over, so words Apiary does not know may count. */
  private toldFailure(ended: boolean): TurnEnd | null {
    const last = this.lastWords
    return last === null ? null : this.words.notices.failure(last.text, last.noticeAt, ended && last.alone, this.deps.now())
  }

  failure(): TurnEnd | null {
    return this.toldFailure(false)
  }

  endOf(result: unknown, { denied, version }: { denied: boolean; version: string | null }): { end: TurnEnd; note: string | null } {
    this.noteStop(result)
    // Text held back as a possible notice has streamed nothing, yet it did follow the card.
    const reason = stopReasonOf(result, denied && this.lastWords === null)
    const failed = FAILURE_WINS.includes(reason) ? this.toldFailure(true) : null
    const note = reason === 'done' && this.unreadable ? this.words.unreadableNote(version) : null
    return { end: failed ?? { reason, error: null, resetsAtMs: null }, note }
  }

  /** What was streaming, then the plan. */
  flush(): NormalizedChatEvent[] {
    const events = this.say()
    if (this.thought !== '') events.push(this.message('assistant', this.takeThought('assistant')))
    const plan = this.plan
    this.plan = null
    if (plan !== null && plan.length > 0) {
      const list = plan.map((e) => `- [${e.status === 'completed' ? 'x' : ' '}] ${acpString(e.content)}`).join('\n')
      events.push(this.message('assistant', [{ type: 'text', text: list }], `${PLAN_ID_PREFIX}${this.deps.newId()}`))
    }
    return events
  }
}

/** The `options` event of `configOptions`; none when there are none. */
export function configEvents(configOptions: unknown, words: Pick<AcpWords, 'modes' | 'effortOption'>): NormalizedChatEvent[] {
  const byId = new Map(acpRecords(configOptions).map((o) => [acpString(o.id), o]))
  if (byId.size === 0) return []
  const effortOption = byId.get(words.effortOption)
  const efforts = acpRecords(effortOption?.options)
    .flatMap(({ value, name }): ChatEffort[] => (isEffortId(value) ? [{ id: value, label: acpString(name) || value }] : []))
  const models: ChatModelInfo[] = acpRecords(byId.get('model')?.options)
    .map((o) => ({ value: acpString(o.value), displayName: acpString(o.name) || acpString(o.value), description: '', efforts }))
  const effort = effortOption?.currentValue
  const mode = modeOf(words, byId.get('mode')?.currentValue)
  const model = byId.get('model')?.currentValue
  return [{
    type: 'options',
    ...(typeof model === 'string' && { model, models }),
    ...(isEffortId(effort) && { effort }),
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

function optionIdsOf(params: unknown, kind: string): string[] {
  return acpRecords(isRecord(params) ? params.options : null).flatMap((o) => (acpString(o.kind) === kind && acpString(o.optionId) !== '' ? [acpString(o.optionId)] : []))
}

/** Two that allow reach differently far, and a button cannot say which it means. */
function onlyOption(params: unknown, kind: string): string | null {
  const [id, ...others] = optionIdsOf(params, kind)
  return others.length === 0 ? id ?? null : null
}

const OPTION_KINDS = new Map<string, PermissionOptionKind>([
  ['allow_once', 'allow-once'], ['allow_always', 'allow-always'], ['reject_once', 'reject-once'], ['reject_always', 'reject-always'],
])

/** The agent's own choices, for a card whose plain buttons could not say what each does; null when they can. */
function ownOptions(params: unknown): PermissionOption[] | null {
  const options = acpRecords(isRecord(params) ? params.options : null)
    .map((o): PermissionOption => ({ id: acpString(o.optionId), kind: OPTION_KINDS.get(acpString(o.kind)) ?? 'unknown', label: acpString(o.name) }))
  const kinds = new Set(options.map((o) => o.kind))
  return kinds.size < options.length || kinds.has('unknown') ? options : null
}

export function permissionRequest(params: unknown, tools: AcpTools): Omit<ChatPermissionRequest, 'requestId'> {
  const call = isRecord(params) && isRecord(params.toolCall) ? params.toolCall : {}
  const { name, input } = tools.shown(call)
  const options = ownOptions(params)
  return {
    ...(options !== null && { options }),
    toolName: name,
    description: tools.summary(call) || acpString(call.title),
    input,
    canAlwaysAllow: onlyOption(params, 'allow_always') !== null,
  }
}

/** The option a button stands for, never a wider one; null when the agent offered none for it. */
export function optionIdFor(params: unknown, decision: PlainDecision): string | null {
  if (decision.behavior === 'deny') return optionIdsOf(params, 'reject_once')[0] ?? null
  return (decision.always === true ? onlyOption(params, 'allow_always') : null) ?? onlyOption(params, 'allow_once')
}
