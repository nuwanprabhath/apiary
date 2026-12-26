/**
 * What a `codex` terminal is doing, read off its drawn screen. The marks are those of Codex rust-v0.180.0's source, and
 * no screen of it has been recorded: until one is, a screen none of them fits says only "printing" or "quiet".
 */
import { explainActivity } from './activity'
import type { ScreenProfile, ScreenReading } from './screenProfiles'

/** How far up a box may start, how far above the message box the working line can be, and how near the bottom a box's keys are. */
const TAIL_LINES = 40
const ABOVE_COMPOSER = 6
const CODEX_FOOTER_LINES = 2
/** The message box, a message that was sent and the cursor of a choice all begin with it. */
const CODEX_CURSOR = /^\s*›/
const CODEX_CHOICE = /^\s*›\s*\d+\.\s/
const OTHER_CHOICE = /^\s*\d+\.\s/
/** How far apart the choices of one box are, with a line or two of text under each. */
const CHOICE_REACH = 4
const BOX_KEYS = /^\s*(?:press )?enter to (?:submit|confirm|continue)\b/i
/** The whole line, so that an answer quoting it is none. A narrow terminal cuts it short. */
const CODEX_WORKING = /^\s*[•◦]\s.*\((?:\d+h )?(?:\d+m )?\d+s • esc(?: to interrupt\)(?:\s·.*)?|[^)]*…)\s*$/

function lastOf(lines: readonly string[], mark: RegExp, from = 0, end = lines.length): number {
  for (let i = end - 1; i >= Math.max(0, from); i -= 1) if (mark.test(lines[i] ?? '')) return i
  return -1
}

/**
 * The line of an open box's cursor, or of its keys; -1 when none is open. A box takes the message box's place, so its
 * cursor is the last one on the screen. A numbered list typed and not sent reads the same: a message is then held back.
 */
function openBox(lines: readonly string[], cursor: number): number {
  const beside = [...lines.slice(Math.max(0, cursor - CHOICE_REACH), cursor), ...lines.slice(cursor + 1, cursor + 1 + CHOICE_REACH)]
  if (CODEX_CHOICE.test(lines[cursor] ?? '') && beside.some((line) => OTHER_CHOICE.test(line))) return cursor
  return lastOf(lines, BOX_KEYS, lines.length - CODEX_FOOTER_LINES)
}

function explain(screen: string, lastOutputAtMs: number, now: number, alive: boolean): ScreenReading {
  if (alive) {
    const lines = screen.split('\n').filter((l) => l.trim() !== '').slice(-TAIL_LINES)
    const cursor = lastOf(lines, CODEX_CURSOR)
    // A question's own keys say "esc to interrupt" too, and the turn it holds up can still show as working.
    const waiting = openBox(lines, cursor)
    if (waiting !== -1) return { status: 'waiting', rule: 'prompt', line: lines.length - waiting }
    const end = cursor === -1 ? lines.length : cursor
    const working = lastOf(lines, CODEX_WORKING, end - ABOVE_COMPOSER, end)
    if (working !== -1) return { status: 'running', rule: 'spinner', line: lines.length - working }
  }
  return explainActivity('', lastOutputAtMs, now, alive)
}

/** The line under the message box, the last on the screen. A box that asks takes the place of both. */
const CODEX_UNDER_MESSAGE = /^\s*\? for shortcuts\b|\b\d+% context left\s*$/

function takesMessage(screen: string): boolean {
  const lines = screen.split('\n').filter((l) => l.trim() !== '')
  return CODEX_UNDER_MESSAGE.test(lines.at(-1) ?? '') && lastOf(lines, CODEX_CURSOR) !== -1
}

/** Its questions are answered in the terminal itself. */
export const CODEX_SCREEN: ScreenProfile = { explain, question: () => null, notice: () => null, takesMessage }
