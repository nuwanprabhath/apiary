/** How a Codex turn ended. Only `turn/completed` ends one; an `error` before it may hold the reason. Pure. */
import type { ChatStopReason, TurnEnd } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import { codexText } from './fields'
import { CODEX_SIGNED_OUT_TEXT } from './probe'

export type CodexTurnEnd =
  | { kind: 'finished' }
  | { kind: 'stopped' }
  /** `lifts`: it is one that lifts at a time, which only the usage windows say (`limitLiftsAt`). */
  | { kind: 'limit'; error: string; lifts: boolean }
  | { kind: 'signed-out'; error: string }
  | { kind: 'length' | 'refused' | 'denied' | 'failed'; error: string }
  /** Codex ended the turn in a way no reader knows. */
  | { kind: 'unknown'; error: string }

/** The `codexErrorInfo` names that are more than a failure; every other one, known or not, is a failure in Codex's own words. */
const ERROR_MEANS = new Map<string, 'lifting-limit' | 'limit' | 'length' | 'refused' | 'denied' | 'signed-out'>([
  ['usageLimitExceeded', 'lifting-limit'], ['rateLimitExceeded', 'lifting-limit'],
  ['sessionBudgetExceeded', 'limit'], ['apiKeySpendLimitExceeded', 'limit'], ['projectSpendLimitExceeded', 'limit'],
  ['organizationSpendLimitExceeded', 'limit'], ['gatewaySpendLimitExceeded', 'limit'],
  ['contextWindowExceeded', 'length'],
  ['cyberPolicy', 'refused'], ['bioPolicy', 'refused'], ['misalignmentPolicyViolation', 'refused'], ['inferenceHookDenied', 'refused'],
  ['tooManyDenials', 'denied'],
  ['unauthorized', 'signed-out'],
])

/** `codexErrorInfo` is a name, or an object with that one key and its details. */
function errorInfo(info: unknown): { name: string; httpStatus: unknown } {
  if (!isRecord(info)) return { name: codexText(info), httpStatus: null }
  const [entry, ...more] = Object.entries(info)
  if (entry === undefined || more.length > 0) return { name: '', httpStatus: null }
  return { name: entry[0], httpStatus: isRecord(entry[1]) ? entry[1].httpStatusCode : null }
}

function failedEnd(error: unknown): CodexTurnEnd {
  const said = isRecord(error) ? codexText(error.message) : ''
  const { name, httpStatus } = errorInfo(isRecord(error) ? error.codexErrorInfo : null)
  const text = said !== '' ? said : name !== '' ? `Codex failed and gave only a name for it: ${name}.` : 'Codex failed without saying why.'
  const means = httpStatus === 401 ? 'signed-out' : ERROR_MEANS.get(name)
  switch (means) {
    case undefined: return { kind: 'failed', error: text }
    case 'signed-out': return { kind: 'signed-out', error: CODEX_SIGNED_OUT_TEXT }
    case 'lifting-limit':
    case 'limit': return { kind: 'limit', error: text, lifts: means === 'lifting-limit' }
    case 'length':
    case 'refused':
    case 'denied': return { kind: means, error: text }
  }
}

/** `turn` is that of `turn/completed`; `lastError` the last `error` of the turn Codex did not mean to retry. */
export function readTurnEnd(turn: unknown, lastError: unknown = null): CodexTurnEnd {
  const status = isRecord(turn) ? codexText(turn.status) : ''
  switch (status) {
    case 'completed': return { kind: 'finished' }
    case 'interrupted': return { kind: 'stopped' }
    case 'failed': return failedEnd((isRecord(turn) ? turn.error : null) ?? lastError)
    default: return { kind: 'unknown', error: `Codex ended the turn in a way Apiary cannot read (${status === '' ? 'no status' : `"${status}"`}).` }
  }
}

const STOP_REASON_OF: Record<CodexTurnEnd['kind'], ChatStopReason> = {
  finished: 'done', stopped: 'interrupted', limit: 'quota', length: 'length', refused: 'refused', denied: 'denied',
  'signed-out': 'failed', failed: 'failed', unknown: 'failed',
}

/** `liftsAtMs` counts only for a limit that lifts by itself. */
export const chatTurnEnd = (end: CodexTurnEnd, liftsAtMs: number | null): TurnEnd => ({
  reason: STOP_REASON_OF[end.kind],
  error: 'error' in end ? end.error : null,
  resetsAtMs: end.kind === 'limit' && end.lifts ? liftsAtMs : null,
})
