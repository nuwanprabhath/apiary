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

/**
 * One line of safe text to put inside an `<<<UNTRUSTED` … `>>>` fence: control characters and line
 * breaks become spaces, and every `>` becomes `›`, so no run of `>` can appear inside the text and
 * close the fence around it.
 */
export function oneLine(s: string, max: number): string {
  return s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/>/g, '›').slice(0, max)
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
