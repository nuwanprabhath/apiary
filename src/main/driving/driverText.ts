import type { ChatState } from '@shared/domain/chat'
import { ESC } from '@shared/pasteSafe'

const MAX_DRIVEN_MESSAGE_CHARS = 20_000
export const MAX_EVENT_TEXT = 6000
const MAX_PROMPT_LINES = 40
const MAX_PROMPT_SCREEN_CHARS = 3000
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g')

/** The bottom of a rendered screen: its non-blank lines, ANSI stripped, within the event's limits. */
export function promptLines(screen: string): string {
  const lines = screen.replace(ANSI, '').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '').slice(-MAX_PROMPT_LINES)
  const text = lines.join('\n')
  return text.length > MAX_PROMPT_SCREEN_CHARS ? text.slice(text.length - MAX_PROMPT_SCREEN_CHARS) : text
}

/** The final assistant text of a chat's last turn, '' when it ended with none. */
export function finalText(state: ChatState): string {
  for (let i = state.live.length - 1; i >= 0; i--) {
    const message = state.live[i]
    if (message === undefined || message.isSidechain) continue
    if (message.role === 'user') return ''
    const text = message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
    if (text !== '') return text
  }
  return ''
}

export const cutEventText = (text: string): string => (text.length > MAX_EVENT_TEXT ? `${text.slice(0, MAX_EVENT_TEXT - 1)}…` : text)

/** What an open permission request or form in a chat asks, or null. */
export function pendingQuestion(state: ChatState): string | null {
  const p = state.permissions[0]
  if (p !== undefined) return `permission to use ${p.toolName}${p.description === '' ? '' : ` (${p.description})`}`
  const e = state.elicitations[0]
  return e === undefined ? null : `${e.message} (form from ${e.serverName})`
}

export function checkText(text: string): void {
  if (text.length < 1 || text.length > MAX_DRIVEN_MESSAGE_CHARS) throw new Error(`A message is 1 to ${String(MAX_DRIVEN_MESSAGE_CHARS)} characters.`)
}
