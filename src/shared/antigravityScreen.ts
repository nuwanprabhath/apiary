/**
 * What an `agy` terminal is doing, read off its drawn screen (recorded in
 * `tests/fixtures/agy/terminal-idle-working-permission.txt`). Both marks are tied to the composer (the
 * two rules around the input line) so that a message quoting their words is never taken for them.
 */
import { explainActivity, type ActivityRule, type ActivityStatus } from './activity'

/** How far up from the bottom a permission box starts: the command, and its choices. */
const TAIL_LINES = 40
const COMPOSER_RULE = /^\s*─{8,}\s*$/
/** The permission box replaces the composer, so no rule follows its footer. */
const NAVIGATE_FOOTER = /^\s*↑\/↓ Navigate\b/
const ASKS = /^\s*Requesting permission for:/
const CURSOR_CHOICE = /^\s*>\s*\d+\.\s/
const SPINNER = /^\s*[\u2800-\u28ff]\s+(?:Generating|Running command)\.\.\./

/** The last line before `end` that `mark` matches, or -1. */
function lastBefore(lines: readonly string[], mark: RegExp, end = lines.length): number {
  for (let i = end - 1; i >= 0; i -= 1) if (mark.test(lines[i] ?? '')) return i
  return -1
}

/** The line of the permission box's heading, or null when no box is waiting. */
function promptAt(lines: readonly string[]): number | null {
  const footer = lastBefore(lines, NAVIGATE_FOOTER)
  if (footer === -1 || lastBefore(lines, COMPOSER_RULE) > footer) return null
  const asks = lastBefore(lines, ASKS, footer)
  return asks !== -1 && lines.slice(asks, footer).some((l) => CURSOR_CHOICE.test(l)) ? asks : null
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
