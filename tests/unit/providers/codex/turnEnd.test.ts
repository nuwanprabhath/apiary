import { describe, expect, it } from 'vitest'
import { chatTurnEnd, readTurnEnd } from '../../../../src/main/providers/codex/turnEnd'

const failed = (codexErrorInfo: unknown, message: unknown = 'It broke') => readTurnEnd({ id: 'u', status: 'failed', error: { message, codexErrorInfo, additionalDetails: null } })

describe('how a turn ended', () => {
  it.each([
    [{ status: 'completed' }, { kind: 'finished' }, 'done'],
    [{ status: 'interrupted' }, { kind: 'stopped' }, 'interrupted'],
  ])('%o', (turn, end, reason) => {
    expect(readTurnEnd(turn)).toEqual(end)
    expect(chatTurnEnd(readTurnEnd(turn), 5)).toEqual({ reason, error: null, resetsAtMs: null })
  })

  it.each([
    ['usageLimitExceeded', { kind: 'limit', error: 'It broke', lifts: true }, 'quota'],
    ['rateLimitExceeded', { kind: 'limit', error: 'It broke', lifts: true }, 'quota'],
    ['sessionBudgetExceeded', { kind: 'limit', error: 'It broke', lifts: false }, 'quota'],
    ['organizationSpendLimitExceeded', { kind: 'limit', error: 'It broke', lifts: false }, 'quota'],
    ['contextWindowExceeded', { kind: 'length', error: 'It broke' }, 'length'],
    ['cyberPolicy', { kind: 'refused', error: 'It broke' }, 'refused'],
    ['tooManyDenials', { kind: 'denied', error: 'It broke' }, 'denied'],
    ['serverOverloaded', { kind: 'failed', error: 'It broke' }, 'failed'],
    [{ httpConnectionFailed: { httpStatusCode: 502 } }, { kind: 'failed', error: 'It broke' }, 'failed'],
    [{ activeTurnNotSteerable: { turnKind: 'review' } }, { kind: 'failed', error: 'It broke' }, 'failed'],
  ])('failed with %o', (info, end, reason) => {
    expect(failed(info)).toEqual(end)
    expect(chatTurnEnd(failed(info), null)).toEqual({ reason, error: 'It broke', resetsAtMs: null })
  })

  it.each(['unauthorized', { responseStreamConnectionFailed: { httpStatusCode: 401 } }])('signed out, by %o, says what to do', (info) => {
    expect(failed(info)).toEqual({ kind: 'signed-out', error: 'Codex is signed out. Run codex login in a terminal, then check again.' })
  })

  it('a name nobody knows is a failure in Codex\'s own words, or with its name when there are none', () => {
    for (const info of ['quantumFluxExceeded', 'constructor', { a: 1, b: 2 }, 7, null]) expect(failed(info)).toEqual({ kind: 'failed', error: 'It broke' })
    expect(failed('quantumFluxExceeded', null)).toEqual({ kind: 'failed', error: 'Codex failed and gave only a name for it: quantumFluxExceeded.' })
  })

  it.each([[{ status: 'evaporated' }, '"evaporated"'], [{ status: 'inProgress' }, '"inProgress"'], [{}, 'no status'], [null, 'no status']])(
    '%o is an end Apiary cannot read, never a finished turn', (turn, said) => {
      expect(readTurnEnd(turn)).toEqual({ kind: 'unknown', error: `Codex ended the turn in a way Apiary cannot read (${said}).` })
      expect(chatTurnEnd(readTurnEnd(turn), null).reason).toBe('failed')
    })

  it('a time belongs only to a limit that lifts, and none is read out of the words', () => {
    const limit = failed('usageLimitExceeded', 'You’ve hit your usage limit. Try again at 4:05 PM.')
    expect(chatTurnEnd(limit, 1_730_947_200_000).resetsAtMs).toBe(1_730_947_200_000)
    expect(chatTurnEnd(limit, null)).toEqual({ reason: 'quota', error: 'You’ve hit your usage limit. Try again at 4:05 PM.', resetsAtMs: null })
    expect(chatTurnEnd(failed('projectSpendLimitExceeded'), 5).resetsAtMs).toBeNull()
    expect(chatTurnEnd(failed('other'), 5).resetsAtMs).toBeNull()
  })
})
