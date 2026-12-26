/**
 * Claude Code's message box on a rendered screen, and the part of the screen where a question can be. A question takes
 * the box's place, so with a box drawn, what stands above it is conversation, whatever its words, and what is in it is
 * being typed (recorded in `tests/fixtures/typed-input/` and `tests/fixtures/activity/`):
 *
 *     ─────────────────────── (a full-width rule)
 *     ❯ first line of the text
 *       a continuation line, indented two columns
 *     ─────────────────────── (the bottom rule)
 *       hints and the status line
 *
 * Claude draws the box and its questions from the screen's edge. What it says stands two columns in, so a box or a
 * question that a reply quotes is never at the edge.
 */
export const BOX_PROMPT = /^[❯>] ?/
/** The box's left padding on a continuation line. */
export const BOX_INDENT = '  '
const RULE = /^─{10,}/
/** A box taller than this is not Claude's message box. */
const MAX_BOX_LINES = 30

/** Every choice Claude Code draws has this among its keys; its case changed (`Esc to cancel` on 2.1.277, `esc to cancel` on 2.1.351). */
export const CANCEL_KEY = /\besc to cancel\b/i
/** The cursor on a choice, at the edge or one column in. */
const EDGE_CURSOR = /^ ?❯\s+\S/
/** What starts something said or done, a finished turn's line and a tool's result among them. */
const SAID = /^(?:[●⏺✻✽✶✳✢]|\s+⎿)/

/** The box's rows from its prompt line up to, not including, its bottom rule; null when the screen shows none. */
export function findMessageBox(lines: readonly string[]): { prompt: number; bottom: number } | null {
  for (let i = lines.length - 1; i >= 1; i -= 1) {
    if (!BOX_PROMPT.test(lines[i] ?? '')) continue
    // Only the box's prompt sits directly under a full-width rule.
    if (!RULE.test(lines[i - 1] ?? '')) return null
    for (let end = i + 1; end < lines.length && end - i <= MAX_BOX_LINES; end += 1) {
      const line = lines[end] ?? ''
      if (RULE.test(line)) return { prompt: i, bottom: end }
      if (!line.startsWith(BOX_INDENT) && line.trim() !== '') return null
    }
    return null
  }
  return null
}

/** Whether a choice drawn by Claude itself ends right above row `end`, with nothing said after it. */
function choiceEndsAt(lines: readonly string[], end: number): boolean {
  let cursor = false
  for (let i = end - 1; i >= 0; i -= 1) {
    const line = lines[i] ?? ''
    if (SAID.test(line)) return false
    if (cursor && RULE.test(line)) return true
    cursor ||= EDGE_CURSOR.test(line)
  }
  return false
}

/**
 * The part of `screen` where Claude can be asking something: what is under its message box, or the whole screen when it
 * shows no box. Also the whole screen when the box may not be one, or not the last word: a choice's keys under it, or a
 * choice right above it. A message typed over a question answers it, so what cannot be told counts as one.
 */
export function questionPart(screen: string): string {
  const lines = screen.split('\n')
  const box = findMessageBox(lines)
  if (box === null) return screen
  const under = lines.slice(box.bottom + 1)
  return under.some((l) => CANCEL_KEY.test(l)) || choiceEndsAt(lines, box.prompt - 1) ? screen : under.join('\n')
}
