/** The failed turns agy reports as text of its own, "\n⚠ …\n", before it ends the turn normally. Pure. */
import type { TurnEnd } from '@shared/domain/chat'
import { errorMessage } from '@shared/errors'

const NOTICE = /^⚠\ufe0f?[ \t]*(.*)$/
/** agy writes one under a notice on some plans. */
const ERROR_ID = /^\W*error id\b/i
/** How agy sends a notice: one piece, on a line of its own. */
const NOTICE_PIECE = /^(\r?\n)?⚠\ufe0f?[ \t]+[^\r\n]+\r?\n/
const FRAMED = /^\r?\n⚠[ \t]+[^\r\n]+\r?\n$/

/** What agy says when it has given up; a warning it can still recover from ("API error (attempt 2)") is not here. */
const GAVE_UP: readonly RegExp[] = [
  /^[A-Z][A-Z0-9_]+ \(code \d{3}\): \S/,
  /^(?:agent executor error|failed to construct executor): \S/,
  /^Agent execution terminated due to error\.?$/,
  /^There was a network issue connecting to the server\b/,
  /^Individual quota reached\b/,
  /\bquota (?:reached|exhausted)\b.*\bresets in \d/i,
]

const NAMES_A_LIMIT = /quota|rate.?limit|limit (reached|exceeded)|exhausted|\b429\b/i
/** A busy server, which can call itself exhausted too. */
const SERVER_BUSY = /\b(?:code|error) 5\d\d\b/i

const RESET_UNIT_MS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }
const RESET = /\bresets? (?:in|after) ((?:\d+(?:\.\d+)?\s*(?:d(?:ays?)?|h(?:ours?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)(?![a-z])[\s,]*)+)/i

/** "Resets in 4h33m33s" or "reset in 4 hours, 33 minutes", counted from `now`. */
function resetIn(text: string, now: number): number | null {
  // Units run together ("4h33m"), so each is set apart before it is read.
  const spaced = text.replace(/(\d)([dhms])(?=\d)/gi, '$1$2 ')
  const said = RESET.exec(spaced)?.[1]
  if (said === undefined) return null
  let ms = 0
  for (const [, count, unit] of said.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) ms += Number(count) * (RESET_UNIT_MS[(unit ?? '').toLowerCase()] ?? 0)
  return now + ms
}

function failedWith(error: string, now: number): TurnEnd {
  return NAMES_A_LIMIT.test(error) && !SERVER_BUSY.test(error)
    ? { reason: 'quota', error, resetsAtMs: resetIn(error, now) }
    : { reason: 'failed', error, resetsAtMs: null }
}

/** The end of a turn whose prompt agy rejected. */
export const errorEnd = (error: unknown, now: number = Date.now()): TurnEnd => failedWith(errorMessage(error), now)

const saidLines = (text: string): string[] => text.split(/\r?\n/).filter((line) => line.trim() !== '')
/** Also true of text that has only begun, and may yet turn out to be a notice. */
export const onlyNotices = (text: string): boolean => saidLines(text).every((line) => NOTICE.test(line) || ERROR_ID.test(line))

/** Where a notice begins in `before + piece`, when `piece` starts one after other words; null when it does not. */
export function noticeStart(before: string, piece: string): number | null {
  const match = NOTICE_PIECE.exec(piece)
  return match !== null && (match[1] !== undefined || before.endsWith('\n')) ? before.length : null
}

/**
 * How the turn failed, when its last message is a notice or ends in one (`noticeAt`); null when it is
 * the agent's own words, which may quote an error or end in a caution. `alone`: the turn has nothing
 * else in it, so a notice in words Apiary does not know counts too.
 */
export function turnFailure(text: string, noticeAt: number | null, alone: boolean, now: number): TurnEnd | null {
  const notice = onlyNotices(text) ? text : noticeAt === null ? '' : text.slice(noticeAt)
  if (!onlyNotices(notice)) return null
  const said = saidLines(notice).flatMap((line) => NOTICE.exec(line)?.[1]?.trim() ?? []).at(-1)
  if (said === undefined) return null
  return GAVE_UP.some((pattern) => pattern.test(said)) || (alone && FRAMED.test(text)) ? failedWith(said, now) : null
}

/** Said when a turn ended with nothing to show and something agy sent was dropped. */
export const unreadableNote = (version: string | null): string =>
  `${version === null ? 'agy' : `agy ${version}`} answered in a way Apiary cannot read, so nothing is shown. An update of Apiary may fix it.`
