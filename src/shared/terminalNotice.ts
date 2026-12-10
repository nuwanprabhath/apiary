/**
 * A note Claude Code draws under its spinner and nowhere else: a built-in plugin flags something
 * the person should know ("✦ Heads up · …", "✦ You should know · …") with numbered answers
 * ("1: Learn more   2: Knew this already   0: Dismiss"). It is never written to the session's
 * file, so the chat view can only learn of it from the rendered screen.
 */
export interface TerminalNotice {
  /** "Heads up" or "You should know". */
  tag: string
  text: string
  /** The answers as the terminal offers them; each is answered there, by its key. */
  choices: Array<{ key: string; label: string }>
}

/** The bottom of what is drawn: the note sits just above the input box. Blank rows do not count, or
 *  a screen drawn from the top (a short session in a tall pane) has nothing but blanks there. */
const TAIL_LINES = 20
/** The note's first line: "Heads up · …", led by the plugin's ✦ up to 2.1.340 and by nothing from 2.1.341.
 *  Claude's own replies are led by ●, which never counts, and one may start "Heads up · ". */
const HEAD = /^\s*(?:[^\p{L}\p{N}\s●]\s*)?(Heads up|You should know) · (.+)$/u
const CHOICES_ROW = /^\s*\d: \S/
const CHOICE = /(\d): (.+?)(?=\s{2,}\d: |\s*$)/g
/** What follows a note's text and is not part of it: Claude's reply bullet, the prompt, a rule. */
const NOT_NOTE_TEXT = /^\s*[●❯─]/
/** The most wrapped lines a note's text runs to before its answers. */
const MAX_TEXT_LINES = 8

/**
 * The note on `screen` (plain text lines), or null when none is showing. A note always ends with its
 * numbered answers, which is what tells it from a paragraph of a reply that starts "Heads up · ".
 */
export function readTerminalNotice(screen: string): TerminalNotice | null {
  const lines = screen.split('\n').filter((l) => l.trim() !== '').slice(-TAIL_LINES)
  let head = -1
  lines.forEach((l, i) => { if (HEAD.test(l)) head = i })
  if (head === -1) return null
  const [, tag = '', first = ''] = HEAD.exec(lines[head] ?? '') ?? []
  const text = [first.trim()]
  for (const line of lines.slice(head + 1, head + 2 + MAX_TEXT_LINES)) {
    if (CHOICES_ROW.test(line)) {
      const choices = [...line.matchAll(CHOICE)].map((m) => ({ key: m[1] ?? '', label: (m[2] ?? '').trim() }))
      return { tag, text: text.join(' '), choices }
    }
    if (NOT_NOTE_TEXT.test(line)) return null
    text.push(line.trim())
  }
  return null
}

/** Whether two reads show the same note, so an unchanged one is not a change. */
export function sameNotice(a: TerminalNotice | null | undefined, b: TerminalNotice | null | undefined): boolean {
  if (!a || !b) return !a === !b
  return a.tag === b.tag && a.text === b.text && a.choices.map((c) => c.key + c.label).join() === b.choices.map((c) => c.key + c.label).join()
}
