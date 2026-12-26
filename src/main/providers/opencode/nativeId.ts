/** OpenCode's own session ids, `ses_` and more: not UUIDs, so Apiary keeps one beside its own id. */
import { randomInt } from 'node:crypto'

/** Asked of every id before it is kept or put on a command line, where it can never be read as a flag. */
export const OPENCODE_ID = /^ses_[A-Za-z0-9_]+$/

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const LAST_48_BITS = 0xffff_ffff_ffff

/** An id for a session a terminal is to create: 12 hex digits that fall as time goes on, then 14 of base 62. */
export function newOpenCodeId(now: number): string {
  const time = (LAST_48_BITS - now).toString(16).padStart(12, '0')
  return `ses_${time}${Array.from({ length: 14 }, () => BASE62.charAt(randomInt(BASE62.length))).join('')}`
}
