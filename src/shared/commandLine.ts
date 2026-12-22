/** A command line as the words to run, or a sentence saying why it cannot be split. */
export type SplitCommand = { argv: [string, ...string[]] } | { problem: string }

const SHELL_OPERATORS = ['|', '&', ';', '<', '>', '`', '$(']
const operatorAt = (text: string, i: number): string | undefined => SHELL_OPERATORS.find((op) => text.startsWith(op, i))

/** The word being read; null between words, so that `''` is a word and a run of spaces is not. */
type Word = string | null

/** Reads the quoted text that opens at `start`; null when the quote never closes. */
function readQuoted(text: string, start: number): { value: string; end: number } | null {
  const quote = text[start]
  let value = ''
  for (let i = start + 1; i < text.length; i++) {
    const c = text.charAt(i)
    if (c === quote) return { value, end: i }
    const next = text.charAt(i + 1)
    if (quote === '"' && c === '\\' && (next === '"' || next === '\\')) {
      value += next
      i++
    } else value += c
  }
  return null
}

/**
 * Splits a command line into words for a run WITHOUT a shell: single and double quotes and the
 * backslash work as in a shell, and nothing is expanded. An unquoted shell operator is refused,
 * since without a shell it would reach the program as plain text.
 */
export function splitCommand(text: string): SplitCommand {
  const words: string[] = []
  let word: Word = null
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i)
    const operator = operatorAt(text, i)
    if (operator !== undefined) {
      return { problem: `"${operator}" will not work here, because the command runs without a shell. Put it in a script and use the script's path, or put quotes around it.` }
    }
    if (/\s/.test(c)) {
      if (word !== null) words.push(word)
      word = null
    } else if (c === '"' || c === "'") {
      const quoted = readQuoted(text, i)
      if (quoted === null) return { problem: `A quote (${c}) is opened and never closed.` }
      word = (word ?? '') + quoted.value
      i = quoted.end
    } else if (c === '\\') {
      if (i + 1 === text.length) return { problem: 'The backslash at the end has nothing after it.' }
      i++
      word = (word ?? '') + text.charAt(i)
    } else word = (word ?? '') + c
  }
  if (word !== null) words.push(word)
  const [program, ...args] = words
  if (program === undefined || program === '') return { problem: 'Write the command to run.' }
  return { argv: [program, ...args] }
}
