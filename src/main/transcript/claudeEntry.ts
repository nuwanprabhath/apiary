import { isFiniteNumber, isRecord } from '@shared/guards'

/**
 * The one decoder for a line of a Claude Code session JSONL. The format is not a published
 * interface, so every field is checked here and a field of the wrong type reads as `undefined`;
 * consumers map the typed entry to their own output and never cast.
 */

export type ContentBlock =
  | { type: 'text'; text: string | undefined }
  | { type: 'thinking'; thinking: string | undefined }
  | { type: 'tool_use'; id: string | undefined; name: string | undefined; input: unknown }
  | { type: 'image'; source: ImageSource | undefined }
  | { type: 'tool_result'; toolUseId: string | undefined; content: unknown; isError: boolean }
  | { type: 'other' }

export interface ImageSource { type: string | undefined; mediaType: string | undefined; data: string | undefined }

/** A message's `content`: a plain string, or its blocks (a block that is not an object is dropped). */
export type MessageContent = string | ContentBlock[] | undefined

export interface Origin { kind: string | undefined; name: string | undefined; body: string | undefined }

interface Common {
  uuid: string | undefined
  timestamp: string | undefined
  isSidechain: boolean
  cwd: string | undefined
  gitBranch: string | undefined
  /** A top-level `title` (summary entries carry one). */
  title: string | undefined
  /** A top-level `content`: a string on `system` and `queue-operation`, blocks on some others. */
  content: MessageContent
  /** `message`, read on every kind: an entry without a recognised `type` can still carry one. */
  message: Message | undefined
  /** The model that wrote an assistant entry (`message.model`) and the effort it ran at (top-level `effort`). */
  model: string | undefined
  effort: string | undefined
}

export interface Message { content: MessageContent }

export type ClaudeEntry = Common & (
  | {
    type: 'user'
    origin: Origin | undefined
    isMeta: boolean
    sourceToolUseID: string | undefined
    /** `scheduled` on a prompt Claude Code fired itself (a `CronCreate` job). */
    turnOrigin: string | undefined
    /** The summary Claude Code writes in place of the conversation when it compacts. */
    isCompactSummary: boolean
    /** What a tool call's result recorded beside its text (`toolUseResult`): the job a CronCreate made. */
    toolUseResult: { id: string | undefined; humanSchedule: string | undefined; durable: boolean } | undefined
  }
  /** `contextTokens`: what the model read to write this, so the context's size then; absent when unreported. */
  | { type: 'assistant'; contextTokens?: number }
  | {
    type: 'attachment'
    attachment: { type: string | undefined; prompt: MessageContent; sourceUuid: string | undefined; origin: Origin | undefined } | undefined
  }
  | { type: 'system'; subtype: string | undefined; durationMs: number | undefined }
  | { type: 'queue-operation'; operation: string | undefined }
  | { type: 'custom-title'; customTitle: string | undefined }
  | { type: 'ai-title'; aiTitle: string | undefined }
  | { type: 'other'; rawType: string | undefined }
)

const stringField = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

function block(b: Record<string, unknown>): ContentBlock {
  switch (b.type) {
    case 'text': return { type: 'text', text: stringField(b.text) }
    case 'thinking': return { type: 'thinking', thinking: stringField(b.thinking) }
    case 'tool_use': return { type: 'tool_use', id: stringField(b.id), name: stringField(b.name), input: b.input }
    case 'image': {
      const s = b.source
      return { type: 'image', source: isRecord(s) ? { type: stringField(s.type), mediaType: stringField(s.media_type), data: stringField(s.data) } : undefined }
    }
    case 'tool_result':
      return { type: 'tool_result', toolUseId: stringField(b.tool_use_id), content: b.content, isError: b.is_error === true }
    default: return { type: 'other' }
  }
}

function content(v: unknown): MessageContent {
  if (typeof v === 'string') return v
  if (!Array.isArray(v)) return undefined
  return v.filter(isRecord).map(block)
}

function origin(v: unknown): Origin | undefined {
  return isRecord(v) ? { kind: stringField(v.kind), name: stringField(v.name), body: stringField(v.body) } : undefined
}

function message(v: unknown): Message | undefined {
  return isRecord(v) ? { content: content(v.content) } : undefined
}

/** The context a message's `usage` reports: its input, cached or not; null when it reports none. */
export function contextTokensOf(message: unknown): number | null {
  const usage = isRecord(message) && isRecord(message.usage) ? message.usage : null
  if (usage === null) return null
  const n = (key: string): number => { const v = usage[key]; return typeof v === 'number' ? v : 0 }
  const total = n('input_tokens') + n('cache_read_input_tokens') + n('cache_creation_input_tokens')
  return total > 0 ? total : null
}

/** An entry already parsed from JSON (stream-json carries the same entries), or null for a non-object. */
export function entryOf(value: unknown): ClaudeEntry | null {
  if (!isRecord(value)) return null
  const e = value
  const common: Common = {
    uuid: stringField(e.uuid),
    timestamp: stringField(e.timestamp),
    isSidechain: e.isSidechain === true,
    cwd: stringField(e.cwd),
    gitBranch: stringField(e.gitBranch),
    title: stringField(e.title),
    content: content(e.content),
    message: message(e.message),
    model: isRecord(e.message) ? stringField(e.message.model) : undefined,
    effort: stringField(e.effort),
  }
  switch (e.type) {
    case 'user':
      return {
        ...common, type: 'user', origin: origin(e.origin),
        isMeta: e.isMeta === true, sourceToolUseID: stringField(e.sourceToolUseID),
        turnOrigin: stringField(e.turnOrigin), isCompactSummary: e.isCompactSummary === true,
        toolUseResult: isRecord(e.toolUseResult)
          ? { id: stringField(e.toolUseResult.id), humanSchedule: stringField(e.toolUseResult.humanSchedule), durable: e.toolUseResult.durable === true }
          : undefined,
      }
    case 'assistant': {
      const tokens = contextTokensOf(e.message)
      return { ...common, type: 'assistant', ...(tokens !== null ? { contextTokens: tokens } : {}) }
    }
    case 'attachment': {
      const a = e.attachment
      return {
        ...common, type: 'attachment',
        attachment: isRecord(a) ? { type: stringField(a.type), prompt: content(a.prompt), sourceUuid: stringField(a.source_uuid), origin: origin(a.origin) } : undefined,
      }
    }
    case 'system': return { ...common, type: 'system', subtype: stringField(e.subtype), durationMs: isFiniteNumber(e.durationMs) ? e.durationMs : undefined }
    case 'queue-operation': return { ...common, type: 'queue-operation', operation: stringField(e.operation) }
    case 'custom-title': return { ...common, type: 'custom-title', customTitle: stringField(e.customTitle) }
    case 'ai-title': return { ...common, type: 'ai-title', aiTitle: stringField(e.aiTitle) }
    default: return { ...common, type: 'other', rawType: stringField(e.type) }
  }
}

/** One JSONL line as a typed entry, or null when it is not a JSON object (a truncated last line is normal). */
export function decodeEntry(line: string): ClaudeEntry | null {
  let value: unknown
  try {
    // A byte order mark in front of the first line is not part of the JSON.
    value = JSON.parse(line.charCodeAt(0) === 0xfeff ? line.slice(1) : line)
  } catch {
    return null
  }
  return entryOf(value)
}
