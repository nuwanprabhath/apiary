/**
 * The question picker Claude Code draws for its AskUserQuestion tool in a terminal. While it waits
 * for the answer, the question is not in the session's file (it writes the whole turn once the
 * question is answered; measured on 2.1.334), so the chat can only learn of it from the screen.
 *
 * The picker, as drawn (blank lines dropped):
 *
 *     ←  ☐ Colour  ☐ Placement  ✔ Submit  →     one tab per question; a single question has no arrows
 *     Which colour should the button be?         the current question, possibly wrapped
 *     ❯ 1. Red                                    its options, the cursor on one
 *          A bold colour that stands out.         each option's description, indented
 *       2. Blue
 *       3. Type something.                        Claude Code's own rows, never an option asked
 *       4. Chat about this
 *     Enter to select · Tab/Arrow keys to navigate · Esc to cancel
 */
export interface TerminalQuestion {
  /** Each question's header in the tab row, `done` once it has an answer. */
  tabs: Array<{ label: string; done: boolean }>
  /** The question on screen now. */
  question: string
  options: Array<{ key: string; label: string; description: string }>
  /** A choice box's lines above its question (what the tool will do); absent for a picker. */
  context?: string[]
}

/** How far up from the bottom the picker can start: a question with four long options fills about 30 lines. */
const TAIL_LINES = 40
const FOOTER = /^\s*Enter to select\b.*Esc to cancel\s*$/
const TAB_ROW = /^\s*(←\s+)?[☐☒✔✓]\s+\S/
const TAB = /([☐☒✔✓])\s+(.+?)(?=\s{2,}[☐☒✔✓→]|\s*→?\s*$)/g
/** A numbered option row, the cursor on it or not: its key and its label. */
export const OPTION = /^\s*(?:❯\s*)?(\d+)\.\s+(.+?)\s*$/
const PICKER_RULE = /^\s*[─━]+\s*$/
/** Rows the picker adds to every question: free text, and leaving the picker to talk about it. */
const OWN_ROWS = /^(Type something\.?|Chat about this)$/
/** A long question is drawn with a bar down its left. */
export const QUOTE_BAR = /^\s*[│┃▎]\s?/

/** The picker on `screen` (plain text lines), or null when none is showing. */
export function readTerminalQuestion(screen: string): TerminalQuestion | null {
  const lines = screen.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '').slice(-TAIL_LINES)
  let footer = -1
  lines.forEach((l, i) => { if (FOOTER.test(l)) footer = i })
  if (footer === -1) return null
  let top = -1
  for (let i = footer - 1; i >= 0; i--) if (TAB_ROW.test(lines[i] ?? '')) { top = i; break }
  if (top === -1) return null

  const tabs = [...(lines[top] ?? '').matchAll(TAB)]
    .map((m) => ({ label: (m[2] ?? '').trim(), done: m[1] === '✔' || m[1] === '✓' || m[1] === '☒' }))
    .filter((t) => t.label !== 'Submit')
  const question: string[] = []
  const options: TerminalQuestion['options'] = []
  for (const line of lines.slice(top + 1, footer)) {
    if (PICKER_RULE.test(line)) continue
    const option = OPTION.exec(line)
    if (option !== null) {
      options.push({ key: option[1] ?? '', label: (option[2] ?? '').trim(), description: '' })
      continue
    }
    const last = options.at(-1)
    if (last === undefined) question.push(line.replace(QUOTE_BAR, '').trim())
    else last.description = `${last.description} ${line.trim()}`.trim()
  }
  const asked = options.filter((o) => !OWN_ROWS.test(o.label))
  if (question.length === 0 || asked.length === 0) return null
  return { tabs, question: question.join(' '), options: asked }
}

/** Whether two reads show the same picker, so an unchanged one is not a change. */
export function sameQuestion(a: TerminalQuestion | null | undefined, b: TerminalQuestion | null | undefined): boolean {
  if (!a || !b) return !a === !b
  return JSON.stringify(a) === JSON.stringify(b)
}
