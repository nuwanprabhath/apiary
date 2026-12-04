import { isRecord } from '@shared/guards'

/**
 * A tool result's content as text. Claude Code writes it as a string, or (2.1.336, `SendMessage`
 * and `Agent` among others) as an array of `{ type: 'text', text }` blocks: those are joined, so a
 * reader matching the result's text (`"resumedAgentId":"…"`) sees it as written, not JSON-escaped.
 * Anything else (an image in the result) stays its JSON.
 */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content) && content.length > 0 && content.every(isTextBlock)) return content.map((b) => b.text).join('\n')
  return JSON.stringify(content)
}

const isTextBlock = (b: unknown): b is { type: 'text'; text: string } =>
  isRecord(b) && b.type === 'text' && typeof b.text === 'string'
