/**
 * What an `agy` terminal is doing, read off its drawn screen (recorded in
 * `tests/fixtures/agy/terminal-*.txt`). Both marks are tied to the composer (the two rules around the
 * input line) so that a message quoting their words is never taken for them.
 */
import { explainActivity, type ActivityRule, type ActivityStatus } from './activity'

/** How far up from the bottom a box starts: the command, and its choices. */
const TAIL_LINES = 40
const COMPOSER_RULE = /^\s*─{8,}\s*$/
const INPUT_LINE = /^\s*>/
/** A box replaces the composer, so none follows its footer. agy writes the keys in either case. */
const NAVIGATE_FOOTER = /^\s*↑\/↓ navigate\b/i
const ASKS = /^\s*Requesting permission for:/
/** The trust question's choices are words, a permission's are numbered. */
const CURSOR_CHOICE = /^\s*>\s*\S/
const SPINNER = /^\s*[\u2800-\u28ff]\s+(?:Generating|Running command)\.\.\./

/** The last line before `end` that `mark` matches, or -1. */
function lastBefore(lines: readonly string[], mark: RegExp, end = lines.length): number {
  for (let i = end - 1; i >= 0; i -= 1) if (mark.test(lines[i] ?? '')) return i
  return -1
}

/** The composer's lower rule, or -1: the last two rules are its own when they have one width and the input line between them. */
function composerEnd(lines: readonly string[]): number {
  const lower = lastBefore(lines, COMPOSER_RULE)
  const upper = lastBefore(lines, COMPOSER_RULE, lower)
  return upper !== -1 && lines[upper]?.trim() === lines[lower]?.trim() && INPUT_LINE.test(lines[upper + 1] ?? '') ? lower : -1
}

/**
 * The line of the waiting box's heading, or of its cursor when the heading is not a known one; null
 * when no box is waiting. Enter takes the cursor's choice, which is "Yes" in the trust question.
 */
function promptAt(lines: readonly string[]): number | null {
  const footer = lastBefore(lines, NAVIGATE_FOOTER)
  const composer = composerEnd(lines)
  // A rule alone under the box can be the person's status line.
  if (footer === -1 || composer > footer) return null
  const cursor = lastBefore(lines, CURSOR_CHOICE, footer)
  if (cursor === -1) return null
  const asks = lastBefore(lines, ASKS, cursor)
  if (asks !== -1) return asks
  // A list under the composer completes what is being typed.
  return composer === -1 ? cursor : null
}

/** The spinner sits on the line above the composer's upper rule. */
function spinnerAt(lines: readonly string[]): number | null {
  const upper = lastBefore(lines, COMPOSER_RULE, lastBefore(lines, COMPOSER_RULE))
  return upper > 0 && SPINNER.test(lines[upper - 1] ?? '') ? upper - 1 : null
}

export function explainAntigravityActivity(
  screen: string,
  lastOutputAtMs: number,
  now: number,
  alive: boolean,
): { status: ActivityStatus; rule: ActivityRule; line: number | null } {
  if (alive) {
    const lines = screen.split('\n').filter((l) => l.trim() !== '').slice(-TAIL_LINES)
    const asked = promptAt(lines)
    if (asked !== null) return { status: 'waiting', rule: 'prompt', line: lines.length - asked }
    const spinning = spinnerAt(lines)
    if (spinning !== null) return { status: 'running', rule: 'spinner', line: lines.length - spinning }
  }
  // With no mark to find, only "gone", "printing" and "quiet" are left; a blank screen has none of Claude's.
  return explainActivity('', lastOutputAtMs, now, alive)
}
