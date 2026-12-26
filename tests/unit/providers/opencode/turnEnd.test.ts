import { describe, expect, it } from 'vitest'
import { promptEnd, promptErrorEnd } from '../../../../src/main/providers/opencode/turnEnd'

const NOW = 1000
const failure = (errorName: string | undefined, more = {}, code = -32603) => ({ code, message: 'Rate limit exceeded', data: { service: 'session', errorName, ...more } })

describe('how a turn ends', () => {
  it.each([
    ['end_turn', false, 'done'], ['max_tokens', false, 'length'], ['refusal', false, 'refused'], ['cancelled', false, 'interrupted'], ['cancelled', true, 'denied'], ['end_turn', true, 'done'],
  ])('%s (card refused: %s) is %s', (stopReason, refused, reason) => {
    expect(promptEnd({ stopReason, _meta: {} }, refused)).toEqual({ reason, error: null, resetsAtMs: null })
  })

  it.each([{ stopReason: 'evaporated' }, {}, null, { stopReason: 7 }])('%o is a failure that says it cannot be read', (result) => {
    expect(promptEnd(result, false)).toMatchObject({ reason: 'failed', error: expect.stringContaining('cannot read') as string })
  })

  it.each(['provider.rate-limit', 'provider.chatgpt-limit', 'provider.chatgpt-workspace-limit', 'provider.go-limit', 'provider.free-limit', 'provider.budget-limit', 'provider.model-budget-limit'])('%s is a limit', (name) => {
    expect(promptErrorEnd(failure(name, { status: 429, retryAfterMs: 60_000 }), NOW)).toEqual({ reason: 'quota', error: 'Rate limit exceeded', resetsAtMs: 61_000 })
  })

  it('a limit with no time that can be used has none, and is known by its code alone', () => {
    for (const retryAfterMs of [undefined, null, 'soon', -5, Number.NaN]) expect(promptErrorEnd(failure('provider.quota', { retryAfterMs }, -32003), NOW)).toMatchObject({ reason: 'quota', resetsAtMs: null })
    expect(promptErrorEnd({ code: -32003, message: 'No credit' }, NOW)).toEqual({ reason: 'quota', error: 'No credit', resetsAtMs: null })
  })

  it('a sign-in that was not accepted says what to run', () => {
    expect(promptErrorEnd({ code: -32000, message: 'provider authentication required' }, NOW)).toMatchObject({ reason: 'failed', error: expect.stringContaining('opencode auth login') as string })
  })

  it.each(['provider.no-route', 'provider.transport', 'ServerUnavailable', 'provider.brand-new', undefined])('%s is a failure in its own words, also when they name a limit', (name) => {
    expect(promptErrorEnd(failure(name), NOW)).toEqual({ reason: 'failed', error: 'Rate limit exceeded', resetsAtMs: null })
  })

  it('a failure without words still says something', () => {
    expect(promptErrorEnd({ code: -32603, data: { errorName: 'provider.internal' } }, NOW)).toEqual({ reason: 'failed', error: 'OpenCode failed and gave only a name for it: "provider.internal".', resetsAtMs: null })
    for (const damaged of [null, 'x', {}, { data: 'x' }]) expect(promptErrorEnd(damaged, NOW)).toEqual({ reason: 'failed', error: 'OpenCode failed without saying why.', resetsAtMs: null })
  })
})
