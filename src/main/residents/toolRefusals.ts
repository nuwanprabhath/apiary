import type { ResidentRefusal } from '@shared/domain/residents'
import { isRecord } from '@shared/guards'

const REASON_MAX = 160
const REFUSAL_KINDS_KEPT = 30
/** How many kinds of refusal a status carries. */
export const REFUSALS_SHOWN = 8

/** From here up the shell could not run the command (126, 127) or something ended it: below, the command ran and this is its answer. */
const FIRST_FAILED_EXIT = 126
const exitCode = (text: string): number | null => { const m = /^Exit code (\d+)\s*$/.exec(text.split('\n')[0] ?? ''); return m === null ? null : Number(m[1]) }

/** The first line; for a command that could not run, with the next one, which says why. */
function errorLine(text: string): string {
  const [first = '', second = ''] = text.replace(/<\/?tool_use_error>/g, '').trim().split('\n')
  return (exitCode(first) ?? 0) >= FIRST_FAILED_EXIT && second.trim() !== '' ? `${first.trim()}: ${second.trim()}` : first
}

/** A Bash command that ran and ended with an exit code of its own: often only "nothing found", as from grep. */
export function isPlainExit(tool: string, text: string): boolean {
  const code = exitCode(text)
  return tool === 'Bash' && code !== null && code < FIRST_FAILED_EXIT
}

const capped = (line: string): string => {
  const flat = line.replace(/\s+/g, ' ').trim()
  return flat.length > REASON_MAX ? `${flat.slice(0, REASON_MAX - 1)}…` : flat
}

/** The first line of a tool's error, without Claude Code's `<tool_use_error>` tags, numbers as `#`: one kind per wording. */
export function refusalReason(text: string): string {
  return capped(errorLine(text).replace(/\d+/g, '#'))
}

/** The same line as a person should read it: ids and numbers kept, no closing full stop (the sentence around it adds one). */
export function refusalWording(text: string): string {
  return capped(errorLine(text)).replace(/[.\s]+$/, '')
}

function refusalText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((b) => (isRecord(b) && b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n')
}

/** The refused or failed calls in a stream-json `user` message's tool results, named from the tool uses seen (`names`, by tool use id). */
export function toolErrorsIn(message: unknown, names: ReadonlyMap<string, string>): { id: string; tool: string; text: string }[] {
  if (!isRecord(message) || !Array.isArray(message.content)) return []
  return message.content.flatMap((b) => {
    if (!isRecord(b) || b.type !== 'tool_result' || b.is_error !== true || typeof b.tool_use_id !== 'string') return []
    return [{ id: b.tool_use_id, tool: names.get(b.tool_use_id) ?? 'unknown tool', text: refusalText(b.content) }]
  })
}

/** A resident's refused calls by kind, in memory: the oldest kinds go past `REFUSAL_KINDS_KEPT`. */
export class RefusalTally {
  private readonly byKey = new Map<string, ResidentRefusal>()

  /** Counts one; true when this kind is new. */
  record(tool: string, text: string, at: number): boolean {
    const reason = refusalReason(text)
    const key = `${tool}\n${reason}`
    const known = this.byKey.get(key)
    this.byKey.delete(key)
    this.byKey.set(key, { tool, reason, count: (known?.count ?? 0) + 1, lastAt: at })
    if (this.byKey.size > REFUSAL_KINDS_KEPT) this.byKey.delete(this.byKey.keys().next().value ?? key)
    return known === undefined
  }

  list(): ResidentRefusal[] {
    return [...this.byKey.values()].reverse().slice(0, REFUSALS_SHOWN)
  }
}

/** A resident's own tool uses until their results come, and the refused ones counted (`RefusalTally`). */
export class ToolRefusals {
  /** Tool use id → tool name, so a refused result can name its tool; emptied at each turn's end. */
  private readonly uses = new Map<string, string>()
  private readonly tally = new RefusalTally()

  used(block: Record<string, unknown>): void {
    if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') this.uses.set(block.id, block.name)
  }

  /** The refused or failed calls among a `user` message's tool results, each counted; `novel` when its kind is new. */
  results(message: unknown, at: number): { tool: string; text: string; novel: boolean }[] {
    const errors = toolErrorsIn(message, this.uses).map((e) => ({ tool: e.tool, text: e.text, novel: this.tally.record(e.tool, e.text, at) }))
    if (isRecord(message) && Array.isArray(message.content)) {
      for (const b of message.content) if (isRecord(b) && typeof b.tool_use_id === 'string') this.uses.delete(b.tool_use_id)
    }
    return errors
  }

  clear(): void { this.uses.clear() }

  list(): ResidentRefusal[] { return this.tally.list() }
}
