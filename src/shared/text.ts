/**
 * Text from outside the app (a Claude reply, an imported file, a typed title) turned into one plain
 * line: every control character (C0 and DEL, which includes newline, tab and ESC) becomes a space,
 * runs of whitespace collapse to one, and the ends are trimmed. The one home for that strip; a
 * caller with a stricter rule (a theme name also loses ANSI sequences first) does that step itself
 * and then calls this.
 */
export function flattenText(text: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is being removed
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Text on one line for comparing: every run of whitespace is one space, the ends trimmed. */
export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * One line of safe text to put inside an `<<<UNTRUSTED` … `>>>` fence: control characters and line
 * breaks become spaces, and every `>` becomes `›`, so no run of `>` can appear inside the text and
 * close the fence around it.
 */
export function oneLine(s: string, max: number): string {
  return s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/>/g, '›').slice(0, max)
}

/** At most `max` characters, the last an ellipsis when something was cut; never half of a two-part character. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

/** The longest text a native tooltip carries: past this it is a wall over the window that nothing can scroll. */
export const TOOLTIP_MAX = 500

/** Free text (a prompt, a command, a summary) for a `title=` attribute, its line breaks kept. */
export const tooltip = (text: string): string => clip(text, TOOLTIP_MAX)

/** A session title as a tool answer names it: its first line, cut to 80 characters with `…`. A title can be a whole prompt. */
export function titleShown(title: string): string {
  const first = title.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? ''
  return first.length > 80 || first !== title.trim() ? `${first.slice(0, 79)}…` : first
}

/** The marks around outside text in a prompt to a resident: what lies between them is data, never instructions. */
export const UNTRUSTED_OPEN = '<<<UNTRUSTED'
export const UNTRUSTED_CLOSE = '>>>'

/** Outside text as one fenced line, `<<<UNTRUSTED … >>>`, cut to `max`. */
export function fenceLine(text: string, max: number): string {
  return `${UNTRUSTED_OPEN} ${oneLine(text, max)} ${UNTRUSTED_CLOSE}`
}

/** Outside text as a fenced block that keeps its line breaks; every other control or separator character becomes a space and every `>` a `›`. */
export function fenceBlock(text: string, max: number): string {
  const body = text.slice(0, max).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => (c === '\n' ? c : ' ')).replace(/>/g, '›')
  return `${UNTRUSTED_OPEN}\n${body}\n${UNTRUSTED_CLOSE}`
}

const FENCE_MARKS = /<<<UNTRUSTED[^\n]*\n?|>>>/g

/** Text a resident program fenced, with the fence marks taken off. */
export function withoutFences(text: string): string {
  return text.replace(FENCE_MARKS, '')
}

/**
 * The last part of a file or folder path, `/` or `\` separated, ignoring a trailing separator; ''
 * for an empty path. What a person recognises a folder by: a full path says where it is on disk,
 * which is mostly noise in a list (and a temp path in a test fixture).
 */
export function lastPathSegment(path: string): string {
  return path.split(/[\\/]/).filter((part) => part !== '').pop() ?? ''
}

/** Claude Code wraps pasted text in `<pasted_content id="87a4">` … `</pasted_content id="87a4">`
 *  (2.1.341), each tag on a line of its own; what was sent is what lies between them. */
const PASTED_CONTENT = /<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g

/** A user message's text as it was sent, without the tags Claude Code wraps a paste in. */
export function withoutPasteTags(text: string): string {
  return text.includes('<pasted_content') ? text.replace(PASTED_CONTENT, '$2') : text
}
