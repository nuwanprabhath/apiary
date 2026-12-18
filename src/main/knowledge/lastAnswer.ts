import { decodeEntry } from '../transcript/claudeEntry'
import { MAX_LINE_LENGTH } from '../search/indexer'
import { readTranscriptTail, withSource } from './readWindow'

/** The text blocks of an assistant entry, line breaks kept; null for anything else or an entry with no text. */
function assistantText(line: string): string | null {
  if (line.length > MAX_LINE_LENGTH || line.trim() === '') return null
  const entry = decodeEntry(line)
  if (entry === null || entry.type !== 'assistant' || !entry.message) return null
  const content = entry.message.content
  const parts = typeof content === 'string' ? [content] : (content ?? []).flatMap((b) => (b.type === 'text' && b.text !== undefined ? [b.text] : []))
  const text = parts.join('\n').trim()
  return text === '' ? null : text
}

/**
 * The session's last assistant message with text, from character `offset`, at most `maxChars`, with a footer
 * saying where to read on when more is left. Null when the transcript holds no assistant text.
 */
export async function readLastAnswer(file: string, offset: number, maxChars: number): Promise<string | null> {
  const tail = await withSource(file, (source) => readTranscriptTail(source, 1, assistantText))
  const answer = tail.lines.at(-1)?.text
  if (answer === undefined) return null
  if (offset >= answer.length) return `[The last answer has ${String(answer.length)} characters; offset ${String(offset)} is past its end.]`
  const footerRoom = 80
  const end = Math.min(answer.length, offset + Math.max(1, maxChars - footerRoom))
  const page = answer.slice(offset, end)
  if (offset === 0 && end === answer.length) return page
  const more = end < answer.length ? `; read on with offset ${String(end)}` : ''
  return `${page}\n[characters ${String(offset)}–${String(end)} of ${String(answer.length)}${more}]`
}
