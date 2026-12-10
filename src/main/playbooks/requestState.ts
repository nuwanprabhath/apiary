import { createHmac, timingSafeEqual } from 'node:crypto'
import { isRecord } from '@shared/guards'

/** How long a form's `requestState` stays good: long enough for a person to fill the form in. */
export const REQUEST_STATE_TTL_MS = 10 * 60 * 1000

/** What a `requestState` vouches for: this caller asked about this version of this playbook. */
export interface RequestStateSubject {
  caller: string
  id: string
  updated: string
}

const mac = (key: Buffer, body: string): Buffer => createHmac('sha256', key).update(body).digest()

/**
 * The `requestState` of an `input_required` result: `base64url(json) + '.' + base64url(hmac)`.
 * The client hands it back untouched with the answers, so the server keeps no per-form memory.
 */
export function signRequestState(key: Buffer, s: RequestStateSubject, now: number): string {
  const body = Buffer.from(JSON.stringify({ caller: s.caller, id: s.id, updated: s.updated, exp: now + REQUEST_STATE_TTL_MS })).toString('base64url')
  return `${body}.${mac(key, body).toString('base64url')}`
}

/** Whether `state` was signed with `key` for exactly `expected` and has not expired. */
export function verifyRequestState(key: Buffer, state: string, expected: RequestStateSubject, now: number): boolean {
  const parts = state.split('.')
  if (parts.length !== 2) return false
  const [body = '', given = ''] = parts
  const want = mac(key, body)
  const got = Buffer.from(given, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false
  let v: unknown
  try {
    v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return false
  }
  return isRecord(v) && v.caller === expected.caller && v.id === expected.id && v.updated === expected.updated
    && typeof v.exp === 'number' && now <= v.exp
}
