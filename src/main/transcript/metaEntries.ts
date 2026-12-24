import type { TranscriptBlock, TranscriptMessage } from '@shared/types'
import { withoutPasteTags } from '@shared/text'

/** How a skill's instructions begin when Claude Code loads them (measured on 2.1.302). */
const SKILL_BASE = /^Base directory for this skill: (\S+)/

const joinedText = (blocks: TranscriptBlock[]): string => blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n')

/**
 * Text Claude Code put in the conversation for a tool, not from you: a `user` entry with `isMeta`
 * and the `sourceToolUseID` of the call that loaded it, a skill's instructions above all (pages of
 * them, which the chat drew as if you had written them).
 */
export function loadedContext(isMeta: boolean, sourceToolUseID: string | undefined, blocks: TranscriptBlock[]): TranscriptBlock | null {
  if (!isMeta || sourceToolUseID === undefined) return null
  const text = joinedText(blocks)
  if (text.trim() === '') return null
  const dir = SKILL_BASE.exec(text)?.[1] ?? null
  return { type: 'loaded_context', name: dir === null ? null : dir.replace(/\/+$/, '').split('/').pop() ?? null, text }
}

/** A recurring job's prompt Claude Code fired itself (`isMeta`, `turnOrigin: 'scheduled'`; measured on 2.1.326): not typed by you. */
export function scheduledPrompt(isMeta: boolean, turnOrigin: string | undefined, blocks: TranscriptBlock[]): TranscriptBlock | null {
  if (!isMeta || turnOrigin !== 'scheduled') return null
  const text = joinedText(blocks)
  return text.trim() === '' ? null : { type: 'scheduled_prompt', text }
}

/** The summary Claude Code writes when it compacts a conversation (`isCompactSummary`; measured on 2.1.336): pages long, not typed by you. */
export function compactSummary(isCompactSummary: boolean, blocks: TranscriptBlock[]): TranscriptBlock | null {
  if (!isCompactSummary) return null
  // Its <system-reminder> is a list of tools for Claude, not part of the summary.
  const text = joinedText(blocks).replace(/<system-reminder>[\s\S]*?<\/system-reminder>\s*/g, '')
  return text.trim() === '' ? null : { type: 'compact_summary', text }
}

/** What Claude Code tells Claude about an attached image: how it was scaled, or where its file is (measured on 2.1.358). */
const IMAGE_NOTE = /^\s*\[Image: (?:original \d+x\d+, displayed at [^\]]*|source: [^\n]*)\]\s*$/

/** Whether a user message is only such notes. Told by the text: the live stream does not promise `isMeta`. */
export function isImageNote(blocks: TranscriptBlock[]): boolean {
  return blocks.length > 0 && blocks.every((b) => b.type === 'text' && IMAGE_NOTE.test(b.text))
}

/** A user message's blocks with the tags Claude Code wraps a paste in taken off its text. */
export function withoutPasteTagsIn(blocks: TranscriptBlock[]): TranscriptBlock[] {
  return blocks.map((b) => (b.type === 'text' ? { ...b, text: withoutPasteTags(b.text) } : b))
}

/** The model and effort an assistant entry ran on, as far as it says. */
export function ranOn(entry: { model: string | undefined; effort: string | undefined }): Pick<TranscriptMessage, 'model' | 'effort'> {
  return { ...(entry.model === undefined ? {} : { model: entry.model }), ...(entry.effort === undefined ? {} : { effort: entry.effort }) }
}
