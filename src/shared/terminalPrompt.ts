import { OPTION, QUOTE_BAR, readTerminalQuestion, type TerminalQuestion } from './terminalQuestion'

/** How far up from the bottom a choice box can start: a tool's description and a wrapped option or two. */
const TAIL_LINES = 40
/** Every choice Claude Code draws ends with this footer; its case changed (`Esc to cancel` on 2.1.277, `esc to cancel` on 2.1.351). */
const CANCEL_FOOTER = /\besc to cancel\b/i
const BOX_RULE = /^\s*[─━]{8,}\s*$/
const CURSOR = /^\s*❯\s*(.+?)\s*$/
/** Lines of the box above its question kept as context: what the tool will do. */
const BOX_CONTEXT_LINES = 6

function optionsOf(lines: string[]): { options: TerminalQuestion['options']; first: number } | null {
  const numbered: TerminalQuestion['options'] = []
  let first = -1
  for (let i = 0; i < lines.length; i++) {
    const m = OPTION.exec(lines[i] ?? '')
    if (m !== null) {
      if (first === -1) first = i
      numbered.push({ key: m[1] ?? '', label: (m[2] ?? '').trim(), description: '' })
    } else if (first !== -1) {
      // An option too long for the line wraps onto the next one, without a number.
      const last = numbered.at(-1)
      if (last !== undefined) last.label = `${last.label} ${(lines[i] ?? '').trim()}`
    }
  }
  if (numbered.length > 0) return { options: numbered, first }
  // Options in words (the folder-trust prompt): the cursor's row and the rows at its indent around it.
  const at = lines.findIndex((l) => CURSOR.test(l))
  if (at === -1) return null
  const indent = (l: string): number => l.length - l.trimStart().length
  let top = at
  while (top > 0 && indent(lines[top - 1] ?? '') >= indent(lines[at] ?? '') + 1 && !(lines[top - 1] ?? '').trim().endsWith('?')) top--
  const options = lines.slice(top).map((l) => ({ key: '', label: (CURSOR.exec(l)?.[1] ?? l).trim(), description: '' }))
  return { options, first: top }
}

/**
 * A choice box Claude Code draws in a terminal and waits on: a tool's permission box ("Do you want
 * to proceed?"), a plan's approval, the folder-trust prompt. Read from the box's top rule to its
 * `esc to cancel` footer: the question is the last line ending in `?` above the options (the box's
 * title when none does), the lines above it are its context.
 */
function readChoiceBox(screen: string): TerminalQuestion | null {
  const lines = screen.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '').slice(-TAIL_LINES)
  let footer = -1
  lines.forEach((l, i) => { if (CANCEL_FOOTER.test(l) && !OPTION.test(l)) footer = i })
  if (footer === -1) return null
  let top = 0
  for (let i = footer - 1; i >= 0; i--) if (BOX_RULE.test(lines[i] ?? '')) { top = i + 1; break }
  const box = lines.slice(top, footer).filter((l) => !BOX_RULE.test(l))
  const found = optionsOf(box)
  if (found === null || found.first === 0) return null
  const above = box.slice(0, found.first).map((l) => l.replace(QUOTE_BAR, '').trim())
  const asked = above.map((l, i) => ({ l, i })).filter(({ l }) => l.endsWith('?')).at(-1)
  const question = asked?.l ?? above[0] ?? ''
  const context = (asked === undefined ? above.slice(1) : above.slice(0, asked.i)).slice(-BOX_CONTEXT_LINES)
  return { tabs: [], question, options: found.options, ...(context.length > 0 ? { context } : {}) }
}

/**
 * What Claude is waiting on in a terminal, read off its screen: an AskUserQuestion picker, or any
 * other choice box. Null when the screen shows none. The session's file has neither until it is answered.
 */
export function readTerminalPrompt(screen: string): TerminalQuestion | null {
  return readTerminalQuestion(screen) ?? readChoiceBox(screen)
}
