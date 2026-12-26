/** The reads every reader here starts with: what OpenCode sends is data from outside. Shapes are those of OpenCode v2.6.7's documentation and source. */
import { isRecord } from '@shared/guards'
import { clip, squash } from '@shared/text'

/** '' for anything that is not text. */
export const openCodeText = (v: unknown): string => (typeof v === 'string' ? v : '')
/** The objects of a list; none for anything that is not one. */
export const openCodeRecords = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])

const QUOTED_MAX = 60
/** A name OpenCode gave for something, short enough for a line of Apiary's own. */
export const quotedName = (v: unknown): string => (typeof v === 'string' && v.trim() !== '' ? `"${clip(squash(v), QUOTED_MAX)}"` : 'with no name')

/** Said in the chat for each kind of thing no reader knows. */
export const cannotReadText = (what: string): string => `OpenCode sent ${what}, which Apiary cannot read, so it is not shown. An update of Apiary may fix it.`

/** The JSON a command printed, from the first line that opens it: a login profile may print before it. Undefined when there is none. */
export function jsonPrinted(out: string): unknown {
  const at = out.search(/^[[{]/m)
  if (at === -1) return undefined
  try {
    return JSON.parse(out.slice(at))
  } catch {
    return undefined
  }
}
