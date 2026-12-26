/**
 * What an `opencode` terminal is doing, read off its drawn screen. The marks are those of OpenCode v2.6.7's source, and
 * no screen of it has been recorded: until one is, a screen none of them fits says only "printing" or "quiet".
 */
import { explainActivity } from './activity'
import type { ScreenProfile, ScreenReading } from './screenProfiles'

/** How far up a box may start, and how near the bottom the keys that end it are. */
const TAIL_LINES = 40
const FOOTER_LINES = 6
const PERMISSION_HEAD = /^[\s│┃▎]*△ Permission required\b/
const PERMISSION_KEYS = /⇆ select\b.*\benter confirm\b/
/** What Enter does there depends on the question: submit, toggle, open link and more. */
const QUESTION_KEYS = /\benter \w.*\besc (?:dismiss|close)\b/
/** The lower edge of the message box, which a permission or a question takes the place of. A theme with no background has none. */
const MESSAGE_BOX_EDGE = /╹▀{3,}/
/** Its own footer, and the start screen's. */
const LINES_UNDER_MESSAGE_BOX = 2
/** One Escape asks for a second: the turn still runs. */
const INTERRUPT_KEY = /\besc (?:again to )?interrupt\b/

function lastMatch(lines: readonly string[], mark: RegExp, from: number): number {
  for (let i = lines.length - 1; i >= from; i -= 1) if (mark.test(lines[i] ?? '')) return i
  return -1
}

export function explainOpenCodeActivity(screen: string, lastOutputAtMs: number, now: number, alive: boolean): ScreenReading {
  if (alive) {
    const lines = screen.split('\n').filter((l) => l.trim() !== '').slice(-TAIL_LINES)
    // Whatever is above the message box is the conversation's, and may quote these words.
    const footer = Math.max(0, lines.length - FOOTER_LINES, lastMatch(lines, MESSAGE_BOX_EDGE, 0) + 1)
    const asked = lastMatch(lines, PERMISSION_KEYS, footer) === -1 ? -1 : lastMatch(lines, PERMISSION_HEAD, 0)
    // A box can be drawn while the turn it holds up still shows as working, so it is looked for first.
    const waiting = asked === -1 ? lastMatch(lines, QUESTION_KEYS, footer) : asked
    if (waiting !== -1) return { status: 'waiting', rule: 'prompt', line: lines.length - waiting }
    const working = lastMatch(lines, INTERRUPT_KEY, footer)
    if (working !== -1) return { status: 'running', rule: 'spinner', line: lines.length - working }
  }
  return explainActivity('', lastOutputAtMs, now, alive)
}

function hasMessageBox(screen: string): boolean {
  const lines = screen.split('\n').filter((l) => l.trim() !== '')
  return lastMatch(lines, MESSAGE_BOX_EDGE, Math.max(0, lines.length - 1 - LINES_UNDER_MESSAGE_BOX)) !== -1
}

/** Its questions are answered in the terminal itself. */
export const OPENCODE_SCREEN: ScreenProfile = { explain: explainOpenCodeActivity, question: () => null, notice: () => null, takesMessage: hasMessageBox }
