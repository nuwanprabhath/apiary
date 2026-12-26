/** The items of a turn (a message, a thought, a command, a change) as the transcript messages Apiary draws. Pure. */
import type { TranscriptBlock, TranscriptMessage } from '@shared/domain/transcript'
import { isRecord } from '@shared/guards'
import { codexRecords, codexText } from './fields'

type ToolUse = Extract<TranscriptBlock, { type: 'tool_use' }>
type ToolResult = Extract<TranscriptBlock, { type: 'tool_result' }>

/** Codex runs every command through the person's shell. Only that exact wrapping is taken off; anything else is shown as sent. */
const SHELL_WRAPPED = /^(?:\/usr(?:\/local)?|\/opt\/homebrew)?\/bin\/(?:ba|z)?sh -l?c (?:'([^']+)'|([\w./-]+))$/
export function shownCommand(command: string): string {
  const [, quoted, bare] = SHELL_WRAPPED.exec(command) ?? []
  return quoted ?? bare ?? command
}

/** The one file a command only reads, when Codex names it. */
function fileRead(item: Record<string, unknown>): string | null {
  const actions = codexRecords(item.commandActions)
  const [only] = actions
  return actions.length === 1 && only?.type === 'read' && typeof only.path === 'string' && only.path !== '' ? only.path : null
}

const CHANGE_NAMES = new Map([['add', 'Write'], ['update', 'Edit'], ['delete', 'Delete']])

/** One entry of a file change; an entry Apiary cannot read is shown as it was sent. */
function changeOf(change: Record<string, unknown>): { name: string; input: unknown } {
  const kind = isRecord(change.kind) ? change.kind : {}
  const name = CHANGE_NAMES.get(codexText(kind.type))
  if (name === undefined || typeof change.path !== 'string') return { name: 'Edit', input: change }
  return { name, input: {
    file_path: change.path,
    ...(typeof kind.move_path === 'string' && { moved_to: kind.move_path }),
    ...(typeof change.diff === 'string' && { diff: change.diff }),
  } }
}

/** What an approval shows of a file change: the file, or all of them. */
export function changesShown(changes: unknown): { name: string; input: unknown } | null {
  const [first, ...more] = codexRecords(changes).map(changeOf)
  if (first === undefined) return null
  return more.length === 0 ? first : { name: 'Edit', input: { files: [first, ...more].map(({ name, input }) => ({ change: name, ...(isRecord(input) ? input : {}) })) } }
}

/** A kind of item with no reader of its own, whole: a row that says what was sent. */
function anyTool(item: Record<string, unknown>): { name: string; input: unknown } {
  const { id: _id, type, status: _status, ...rest } = item
  return { name: codexText(type) || 'unknown', input: rest }
}

function toolsOf(item: Record<string, unknown>): { name: string; input: unknown }[] {
  switch (item.type) {
    case 'commandExecution': {
      const command = shownCommand(codexText(item.command))
      const file = fileRead(item)
      return [file === null ? { name: 'Bash', input: { command } } : { name: 'Read', input: { file_path: file, command } }]
    }
    case 'fileChange': {
      const changes = codexRecords(item.changes).map(changeOf)
      return changes.length > 0 ? changes : [{ name: 'Edit', input: {} }]
    }
    case 'mcpToolCall':
      return [{ name: `mcp__${codexText(item.server)}__${codexText(item.tool)}`, input: item.arguments ?? {} }]
    default:
      return [anyTool(item)]
  }
}

/** An MCP server's answer: its text parts, or the whole of it when it has none. */
function mcpOutput({ result, error }: Record<string, unknown>): string {
  if (isRecord(error)) return codexText(error.message) || JSON.stringify(error)
  if (!isRecord(result)) return codexText(result)
  const said = codexRecords(result.content).map((part) => codexText(part.text)).filter((text) => text !== '')
  if (said.length > 0) return said.join('\n')
  return Object.keys(result).length > 0 ? JSON.stringify(result) : ''
}

const NOT_DONE = new Map([['declined', 'Not allowed.'], ['failed', 'It failed, and Codex did not say why.']])

function outcomeOf(item: Record<string, unknown>): { content: string; isError: boolean } {
  const status = codexText(item.status)
  const isError = NOT_DONE.has(status) || (typeof item.exitCode === 'number' && item.exitCode !== 0) || isRecord(item.error)
  const output = item.type === 'commandExecution' ? codexText(item.aggregatedOutput).replaceAll('\r\n', '\n')
    : item.type === 'mcpToolCall' ? mcpOutput(item) : ''
  return { content: output === '' ? NOT_DONE.get(status) ?? '' : output, isError }
}

/** `base` names the item across the conversation: Codex promises nothing of an item's id outside its turn. */
export const itemBase = (turnId: string, itemId: string): string => `${turnId}:${itemId}`

const itemMessage = (uuid: string, role: TranscriptMessage['role'], timestampMs: number | null, blocks: TranscriptBlock[]): TranscriptMessage =>
  ({ uuid, role, timestampMs, isSidechain: false, blocks })

/** The calls an item stands for: one, or one for each file changed. */
export function callMessage(item: Record<string, unknown>, base: string, timestampMs: number | null): TranscriptMessage {
  const blocks = toolsOf(item).map((tool, i): ToolUse => ({ type: 'tool_use', id: i === 0 ? base : `${base}#${String(i + 1)}`, ...tool }))
  return itemMessage(`${base}:use`, 'assistant', timestampMs, blocks)
}

function resultMessage(item: Record<string, unknown>, base: string, timestampMs: number | null): TranscriptMessage {
  const outcome = outcomeOf(item)
  const blocks = callMessage(item, base, null).blocks.flatMap((b): ToolResult[] => (b.type === 'tool_use' ? [{ type: 'tool_result', toolUseId: b.id, ...outcome }] : []))
  return itemMessage(`${base}:result`, 'user', timestampMs, blocks)
}

/** What the person sent: its text, and a word for each thing that is not text. */
function sentText(content: unknown): string {
  return codexRecords(content).map((part) => (part.type === 'text' ? codexText(part.text) : `[${codexText(part.type) || 'attachment'}]`)).join('\n')
}

function thoughtIn(item: Record<string, unknown>): string {
  const parts = (v: unknown): string => (Array.isArray(v) ? v.map(codexText).filter((text) => text !== '').join('\n\n') : '')
  return parts(item.summary) || parts(item.content)
}

export const textMessage = (kind: 'text' | 'thinking', text: string, base: string, timestampMs: number | null): TranscriptMessage[] =>
  (text.trim() === '' ? [] : [itemMessage(base, 'assistant', timestampMs, [{ type: kind, text }])])

/** A line of Apiary's own about the conversation. */
export const noteMessage = (text: string, uuid: string, timestampMs: number | null): TranscriptMessage =>
  itemMessage(uuid, 'assistant', timestampMs, [{ type: 'recap', text }])

/** A finished item as whole messages; none for one that says nothing. */
export function finishedItem(item: Record<string, unknown>, base: string, timestampMs: number | null): TranscriptMessage[] {
  switch (item.type) {
    case 'userMessage': {
      const text = sentText(item.content)
      return text === '' ? [] : [itemMessage(base, 'user', timestampMs, [{ type: 'text', text }])]
    }
    case 'agentMessage': return textMessage('text', codexText(item.text), base, timestampMs)
    case 'reasoning': return textMessage('thinking', thoughtIn(item), base, timestampMs)
    case 'contextCompaction': return [noteMessage('Codex shortened the conversation to make room for more.', base, timestampMs)]
    default: return [callMessage(item, base, timestampMs), resultMessage(item, base, timestampMs)]
  }
}
