/** What `opencode acp` sends during a turn or a load, as the events and transcript messages Apiary draws. Pure: it starts nothing. */
import type { ChatRetry, TurnEnd } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { TranscriptBlock } from '@shared/domain/transcript'
import { isFiniteNumber, isRecord } from '@shared/guards'
import type { AcpReader, AcpReaderDeps } from '../acp/dialect'
import { childSessionOf } from './child'
import { cannotReadText, openCodeRecords, openCodeText, quotedName } from './fields'
import { optionEvents } from './options'
import { UNTITLED } from './sessions'
import { openCodeOutput, openCodeTool } from './tools'
import { promptEnd } from './turnEnd'

const CALL_STATUSES: ReadonlySet<string> = new Set(['pending', 'in_progress', 'completed', 'failed'])
const isDone = (call: Record<string, unknown>): boolean => call.status === 'completed' || call.status === 'failed'

/** One voice: the conversation's own, or a subagent's. */
interface Voice { role: 'user' | 'assistant'; messageId: string; text: string; thought: string; thoughtId: string }
const silent = (): Voice => ({ role: 'assistant', messageId: '', text: '', thought: '', thoughtId: '' })

/** Turns `session/update` into events, holding the message being written and each tool call. */
export class OpenCodeUpdates implements AcpReader {
  /** By subagent id; '' for the conversation itself. */
  private readonly voices = new Map<string, Voice>()
  private readonly tools = new Map<string, Record<string, unknown>>()
  private readonly unknown = new Set<string>()
  private notes: string[] = []
  private title: string | null = null
  /** The wait OpenCode is in; null once it goes on. */
  retry: ChatRetry | null = null

  constructor(private readonly deps: AcpReaderDeps) {}

  get toolRunning(): boolean {
    return [...this.tools.values()].some((call) => !isDone(call))
  }

  takeTitle(): string | null {
    const { title } = this
    this.title = null
    return title
  }

  /** About what could not be read, each kind once. */
  takeNotes(): string[] {
    const { notes } = this
    this.notes = []
    return notes
  }

  hear(params: Record<string, unknown>): NormalizedChatEvent[] {
    if (!isRecord(params.update)) return this.unreadable('an update without its content')
    // One process can serve several sessions: another's is not this chat's to show.
    const own = this.deps.nativeId()
    if (own !== '' && params.sessionId !== own) return []
    const { update } = params
    const child = childSessionOf(update)?.id ?? ''
    switch (update.sessionUpdate) {
      case 'user_message_chunk': return this.deps.replay || child !== '' ? this.chunk('user', update, child) : []
      case 'agent_message_chunk': return this.chunk('assistant', update, child)
      case 'agent_thought_chunk': return this.think(update, child)
      case 'tool_call':
      case 'tool_call_update': return this.tool(update, child)
      case 'available_commands_update':
        return [{ type: 'commands', commands: openCodeRecords(update.availableCommands).map((c) => ({ name: openCodeText(c.name), description: openCodeText(c.description), argumentHint: '' })) }]
      case 'config_option_update': return optionEvents(update.configOptions)
      case 'usage_update':
        if (child !== '') return []
        return isFiniteNumber(update.used) && isFiniteNumber(update.size) ? [{ type: 'context', used: update.used, window: update.size }] : this.unreadable('how full the conversation is')
      case 'session_info_update': return child === '' ? this.info(update) : []
      case 'compaction_update': return this.compacted(update, child)
      // The finished summary comes whole.
      case 'compaction_summary_chunk': return []
      default: return this.unreadable(`an update of a kind ${quotedName(update.sessionUpdate)}`)
    }
  }

  flush(): NormalizedChatEvent[] {
    this.retry = null
    return [...this.voices.keys()].flatMap((child) => this.finish(child))
  }

  /** One that ends the turn comes as the prompt's own error. */
  failure(): null {
    return null
  }

  endOf(result: unknown, { denied }: { denied: boolean }): { end: TurnEnd; note: null } {
    return { end: promptEnd(result, denied), note: null }
  }

  private unreadable(what: string): [] {
    if (!this.unknown.has(what)) this.notes.push(cannotReadText(what))
    this.unknown.add(what)
    return []
  }

  private message(role: 'user' | 'assistant', blocks: TranscriptBlock[], child: string, uuid = this.deps.newId()): NormalizedChatEvent {
    return { type: 'message', message: { uuid, role, timestampMs: this.deps.replay ? null : this.deps.now(), isSidechain: child !== '', blocks } }
  }

  /** Ends what `child` was writing: OpenCode never says a message is complete. */
  private finish(child: string): NormalizedChatEvent[] {
    const { role, text, thought } = this.voices.get(child) ?? silent()
    this.voices.delete(child)
    const blocks: TranscriptBlock[] = [...(thought === '' ? [] : [{ type: 'thinking' as const, text: thought }]), ...(text === '' ? [] : [{ type: 'text' as const, text }])]
    return blocks.length === 0 ? [] : [this.message(role, blocks, child)]
  }

  private pieceOf(update: Record<string, unknown>): string | null {
    const { content } = update
    if (isRecord(content) && typeof content.text === 'string') return content.text
    if (isRecord(content) && openCodeText(content.type) !== '') return `[${openCodeText(content.type)}]`
    this.unreadable('a message without its words')
    return null
  }

  private chunk(role: 'user' | 'assistant', update: Record<string, unknown>, child: string): NormalizedChatEvent[] {
    const piece = this.pieceOf(update)
    if (piece === null) return []
    const messageId = openCodeText(update.messageId)
    const before = this.voices.get(child)
    const goesOn = before !== undefined && before.role === role && (before.text === '' || before.messageId === messageId)
    const done = goesOn ? [] : this.finish(child)
    const voice = goesOn ? before : silent()
    this.voices.set(child, { ...voice, role, messageId, text: voice.text + piece })
    return role === 'user' || child !== '' || this.deps.replay ? done : [...done, { type: 'text-delta', text: piece }]
  }

  private think(update: Record<string, unknown>, child: string): NormalizedChatEvent[] {
    const piece = this.pieceOf(update)
    if (piece === null) return []
    const before = this.voices.get(child)
    // A thought after words belongs to the next message.
    const done = before === undefined || before.text === '' ? [] : this.finish(child)
    const voice = this.voices.get(child) ?? silent()
    const thoughtId = openCodeText(update.messageId)
    const gap = voice.thought !== '' && voice.thoughtId !== thoughtId ? '\n\n' : ''
    this.voices.set(child, { ...voice, thought: `${voice.thought}${gap}${piece}`, thoughtId })
    return child !== '' || this.deps.replay ? done : [...done, { type: 'thinking-delta', at: this.deps.now() }]
  }

  private tool(update: Record<string, unknown>, child: string): NormalizedChatEvent[] {
    const id = openCodeText(update.toolCallId)
    if (id === '') return this.unreadable('a tool call without its id')
    const before = this.tools.get(id)
    const call = { ...before, ...update }
    this.tools.set(id, call)
    if (!CALL_STATUSES.has(openCodeText(call.status))) this.unreadable(`a tool call in a state ${quotedName(call.status)}`)
    // Updated in place under one id: the first announcement has no input yet.
    const events = [...this.finish(child), this.message('assistant', [{ type: 'tool_use', id, ...openCodeTool(call) }], child, `${id}:use`)]
    if (isDone(call)) events.push(this.message('user', [{ type: 'tool_result', toolUseId: id, ...openCodeOutput(call) }], child, `${id}:result`))
    return events
  }

  private info(update: Record<string, unknown>): NormalizedChatEvent[] {
    const title = openCodeText(update.title)
    if (title !== '' && !UNTITLED.test(title)) this.title = title
    const meta = isRecord(update._meta) ? update._meta : {}
    if (!('opencode/retry' in meta)) return []
    const sent = meta['opencode/retry']
    this.retry = null
    if (sent === null) return []
    if (!isRecord(sent)) return this.unreadable('news of a retry')
    const next = Date.parse(openCodeText(sent.nextRetryAt))
    this.retry = {
      nextAtMs: Number.isNaN(next) ? null : next,
      reason: (isRecord(sent.error) ? openCodeText(sent.error.message) : '') || 'OpenCode did not say why',
    }
    return []
  }

  private compacted(update: Record<string, unknown>, child: string): NormalizedChatEvent[] {
    const uuid = `compaction:${openCodeText(update.compactionId) || this.deps.newId()}`
    const recap = (text: string): NormalizedChatEvent[] => [...this.finish(child), this.message('assistant', [{ type: 'recap', text }], child, uuid)]
    switch (update.status) {
      case 'in_progress': return []
      case 'completed': {
        const text = openCodeRecords(update.summary).map((part) => openCodeText(part.text)).filter((part) => part !== '').join('\n\n')
        if (text === '') return recap('OpenCode shortened the conversation to make room for more.')
        return [...this.finish(child), this.message('user', [{ type: 'compact_summary', text }], child, uuid)]
      }
      case 'failed': return recap('OpenCode could not shorten the conversation.')
      case 'cancelled': return recap('Shortening the conversation was stopped.')
      default: return this.unreadable(`the shortening of the conversation in a state ${quotedName(update.status)}`)
    }
  }
}
