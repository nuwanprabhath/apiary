/** What one thread's notifications say, as the events and transcript messages Apiary draws. Pure: it starts nothing. */
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { isFiniteNumber, isRecord } from '@shared/guards'
import { log } from '../../log/logger'
import { PLAN_ID_PREFIX } from '../journal/lost'
import { codexRecords, codexText } from './fields'
import { callMessage, finishedItem, itemBase, noteMessage, textMessage } from './items'
import { readTurnEnd, type CodexTurnEnd } from './turnEnd'

export interface CodexUpdatesDeps {
  /** Other threads' notifications (a helper's of Codex's own) come over the same pipe and are not this chat's. */
  threadId: string
  now: () => number
}

export interface Heard {
  events: NormalizedChatEvent[]
  /** Set by the one message that ends a turn. What a limit's end still needs is asked for by the caller. */
  ended: CodexTurnEnd | null
}

/** Known, and nothing to draw: said again by a finished item, or read elsewhere (`limits.ts`, `cards.ts`, `probe.ts`). */
const NOT_DRAWN: ReadonlySet<string> = new Set([
  'thread/started', 'thread/archived', 'thread/unarchived', 'thread/compacted', 'turn/diff/updated',
  'item/commandExecution/outputDelta', 'item/fileChange/outputDelta', 'item/mcpToolCall/progress',
  'item/autoApprovalReview/started', 'item/autoApprovalReview/completed',
  'account/updated', 'account/rateLimits/updated', 'mcpServer/startupStatus/updated', 'serverRequest/resolved',
])

type Params = Record<string, unknown>
interface Streaming { kind: 'text' | 'thinking'; text: string }

export class CodexUpdates {
  /** The turn under way; what a steer or an interrupt has to name. */
  private current: string | null = null
  /** Text of items that have not finished, by `itemBase`. */
  private readonly open = new Map<string, Streaming>()
  /** Tool items that have not finished, by `itemBase`: a file change may still grow, and an approval needs its files. */
  private readonly running = new Map<string, Params>()
  private plan: { explanation: string; steps: Params[] } | null = null
  private lastError: unknown = null
  /** Codex said it tries a failed step again, and nothing of the turn has come since. */
  private retrying = false
  /** Something was drawn in this turn. */
  private spoke = false
  private readonly unknown = new Set<string>()

  constructor(private readonly deps: CodexUpdatesDeps) {}

  get turnId(): string | null { return this.current }
  get toolRunning(): boolean { return this.running.size > 0 }

  /** Codex sent something no reader knows in this turn, and nothing it said was shown. */
  get unreadable(): boolean {
    return this.unknown.size > 0 && !this.spoke && this.plan === null && [...this.open.values()].every(({ text }) => text.trim() === '')
  }

  /** The files of a change that is waiting for approval; null when Codex has not said. */
  changesOf(turnId: unknown, itemId: unknown): unknown {
    return this.running.get(itemBase(codexText(turnId), codexText(itemId)))?.changes ?? null
  }

  hear(method: string, given: unknown): Heard {
    const params = isRecord(given) ? given : {}
    if (params.threadId !== undefined && params.threadId !== this.deps.threadId) return { events: [], ended: null }
    if (method === 'turn/completed') return this.completed(params)
    const events = this.events(method, params)
    if (!this.retrying || !method.startsWith('item/')) return { events, ended: null }
    this.retrying = false
    return { events: [{ type: 'retrying', retry: null }, ...events], ended: null }
  }

  private events(method: string, params: Params): NormalizedChatEvent[] {
    switch (method) {
      case 'turn/started': return this.started(params)
      case 'item/started': return this.item(params, false)
      case 'item/completed': return this.item(params, true)
      case 'item/agentMessage/delta': return this.grow('text', params)
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': return this.grow('thinking', params)
      case 'item/reasoning/summaryPartAdded': return this.nextThought(params)
      case 'item/fileChange/patchUpdated': return this.patched(params)
      case 'turn/plan/updated':
        this.plan = { explanation: codexText(params.explanation), steps: codexRecords(params.plan) }
        return []
      case 'thread/tokenUsage/updated': return this.context(params.tokenUsage)
      case 'model/rerouted': return this.rerouted(params)
      case 'error':
        return this.failed(params)
      default:
        if (!NOT_DRAWN.has(method)) this.ignore(method)
        return []
    }
  }

  /** After one it does not try again, `turn/completed` still follows. It never says when the next try is. */
  private failed({ willRetry, error }: Params): NormalizedChatEvent[] {
    if (willRetry !== true) { this.lastError = error; return [] }
    this.retrying = true
    return [{ type: 'retrying', retry: { nextAtMs: null, reason: isRecord(error) ? codexText(error.message) : '' } }]
  }

  private draw(messages: readonly TranscriptMessage[]): NormalizedChatEvent[] {
    if (messages.length > 0) this.spoke = true
    return messages.map((message) => ({ type: 'message', message }))
  }

  private baseOf(params: Params, itemId: unknown): string {
    return itemBase(codexText(params.turnId) || (this.current ?? ''), codexText(itemId))
  }

  private started({ turn }: Params): NormalizedChatEvent[] {
    this.current = isRecord(turn) && typeof turn.id === 'string' ? turn.id : null
    this.lastError = null
    this.spoke = false
    this.retrying = false
    this.unknown.clear()
    return [{ type: 'turn-started', at: this.deps.now() }]
  }

  private item(params: Params, finished: boolean): NormalizedChatEvent[] {
    const { item } = params
    if (!isRecord(item) || codexText(item.id) === '') { this.ignore('an item without an id'); return [] }
    // The chat drew it when it was sent.
    if (item.type === 'userMessage') return []
    const base = this.baseOf(params, item.id)
    const words = item.type === 'agentMessage' || item.type === 'reasoning'
    if (finished) {
      const streamed = this.open.get(base)
      this.open.delete(base)
      this.running.delete(base)
      const whole = finishedItem(item, base, this.deps.now())
      return this.draw(whole.length > 0 || streamed === undefined ? whole : textMessage(streamed.kind, streamed.text, base, this.deps.now()))
    }
    if (words || item.type === 'contextCompaction') return []
    this.running.set(base, item)
    return this.draw([callMessage(item, base, this.deps.now())])
  }

  private grow(kind: Streaming['kind'], params: Params): NormalizedChatEvent[] {
    const base = this.baseOf(params, params.itemId)
    if (typeof params.delta !== 'string') { this.ignore(`a piece of ${kind} without text`); return [] }
    const streaming = this.open.get(base) ?? { kind, text: '' }
    streaming.text += params.delta
    this.open.set(base, streaming)
    return [kind === 'text' ? { type: 'text-delta', text: params.delta } : { type: 'thinking-delta', at: this.deps.now() }]
  }

  private nextThought(params: Params): NormalizedChatEvent[] {
    const thought = this.open.get(this.baseOf(params, params.itemId))
    if (thought !== undefined && thought.text !== '') thought.text += '\n\n'
    return []
  }

  private patched(params: Params): NormalizedChatEvent[] {
    const base = this.baseOf(params, params.itemId)
    const item = this.running.get(base)
    if (item === undefined || !Array.isArray(params.changes)) return []
    const grown = { ...item, changes: params.changes }
    this.running.set(base, grown)
    return this.draw([callMessage(grown, base, this.deps.now())])
  }

  /** What is in the model's window now is the last request, not the sum of them. */
  private context(usage: unknown): NormalizedChatEvent[] {
    const last = isRecord(usage) && isRecord(usage.last) ? usage.last.totalTokens : null
    const window = isRecord(usage) ? usage.modelContextWindow : null
    return isFiniteNumber(last) && isFiniteNumber(window) && window > 0 ? [{ type: 'context', used: last, window }] : []
  }

  private rerouted(params: Params): NormalizedChatEvent[] {
    const model = codexText(params.toModel)
    if (model === '') { this.ignore('a change of model without its name'); return [] }
    const note = noteMessage(`Codex went on with ${model} instead of ${codexText(params.fromModel) || 'the model you chose'}.`, `${this.baseOf(params, 'rerouted')}:${model}`, this.deps.now())
    return [{ type: 'options', model }, { type: 'message', message: note }]
  }

  private completed({ turn }: Params): Heard {
    const id = isRecord(turn) ? codexText(turn.id) : ''
    if (this.current !== null && id !== this.current) { this.ignore('the end of another turn'); return { events: [], ended: null } }
    const events = this.flush()
    this.current = null
    return { events, ended: readTurnEnd(turn, this.lastError) }
  }

  /** What was still being said, then the plan: the turn is over, or the process is gone. */
  flush(): NormalizedChatEvent[] {
    const messages = [...this.open].flatMap(([base, { kind, text }]) => textMessage(kind, text, base, this.deps.now()))
    this.open.clear()
    this.running.clear()
    const plan = this.plan
    this.plan = null
    if (plan !== null && plan.steps.length > 0) {
      const steps = plan.steps.map((s) => `- [${s.status === 'completed' ? 'x' : ' '}] ${codexText(s.step)}`).join('\n')
      messages.push(...textMessage('text', plan.explanation === '' ? steps : `${plan.explanation}\n\n${steps}`, `${PLAN_ID_PREFIX}${this.current ?? String(this.deps.now())}`, this.deps.now()))
    }
    return this.draw(messages)
  }

  private ignore(kind: string): void {
    if (this.unknown.has(kind)) return
    this.unknown.add(kind)
    log.info('chat', 'ignored something Codex sent', { kind })
  }
}

/** Said when a turn ended with nothing to show and something Codex sent was dropped. */
export const codexUnreadableNote = (version: string | null): string =>
  `${version === null ? 'Codex' : `Codex ${version}`} answered in a way Apiary cannot read, so nothing is shown. An update of Apiary may fix it.`
