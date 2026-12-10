import { describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { REQUEST_STATE_TTL_MS, signRequestState, verifyRequestState } from '../../../src/main/playbooks/requestState'

const key = randomBytes(32)
const NOW = Date.parse('2026-12-10T10:00:00Z')
const about = { caller: 'session-a', id: 'pb-1', updated: '2026-12-10T09:00:00.000Z' }

describe('requestState', () => {
  it('verifies for the caller, playbook and version it was signed for', () => {
    const state = signRequestState(key, about, NOW)
    expect(verifyRequestState(key, state, about, NOW + 1000)).toBe(true)
  })

  it('is refused for another caller, another playbook or an edited one', () => {
    const state = signRequestState(key, about, NOW)
    expect(verifyRequestState(key, state, { ...about, caller: 'session-b' }, NOW)).toBe(false)
    expect(verifyRequestState(key, state, { ...about, id: 'pb-2' }, NOW)).toBe(false)
    expect(verifyRequestState(key, state, { ...about, updated: '2026-12-10T09:30:00.000Z' }, NOW)).toBe(false)
  })

  it('is refused once it is older than its lifetime', () => {
    const state = signRequestState(key, about, NOW)
    expect(verifyRequestState(key, state, about, NOW + REQUEST_STATE_TTL_MS + 1)).toBe(false)
  })

  it('is refused when signed with another key, or altered, or not a state at all', () => {
    const state = signRequestState(key, about, NOW)
    expect(verifyRequestState(randomBytes(32), state, about, NOW)).toBe(false)
    const [body, mac] = state.split('.')
    const forged = Buffer.from(JSON.stringify({ ...about, exp: NOW + 10 ** 9 })).toString('base64url')
    expect(verifyRequestState(key, `${forged}.${mac ?? ''}`, about, NOW)).toBe(false)
    expect(verifyRequestState(key, `${body ?? ''}.${'A'.repeat(43)}`, about, NOW)).toBe(false)
    for (const junk of ['', '.', 'abc', 'a.b.c', `${body ?? ''}.`]) expect(verifyRequestState(key, junk, about, NOW)).toBe(false)
  })
})
