import { describe, it, expect, vi, afterEach } from 'vitest'
import { MAIN_ACCOUNT_ID, signInInfo, type AccountsState } from '@shared/domain/accounts'
import { asAccountId } from '@shared/domain/ids'
import { signInWarnings, startSignInWarnings } from '../../../src/main/accounts/signInWarnings'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date(2027, 11, 5, 9).getTime()

const state = (mainSetAt: number | null, workSetAt: number | null): AccountsState => ({
  defaultId: MAIN_ACCOUNT_ID,
  accounts: [
    { id: MAIN_ACCOUNT_ID, label: 'Main', email: null, isMain: true, signIn: mainSetAt === null ? null : signInInfo(mainSetAt) },
    { id: asAccountId('work'), label: 'Work', email: null, isMain: false, signIn: workSetAt === null ? null : signInInfo(workSetAt) },
  ],
})

afterEach(() => { vi.useRealTimers() })

describe('sign-in token warnings', () => {
  it('names each account in its last two weeks or past it, and none with a fresh token or none at all', () => {
    expect(signInWarnings(state(NOW - 360 * DAY, NOW), NOW).map((w) => w.title)).toEqual(['Main: Claude sign-in token stops working in 5 days'])
    expect(signInWarnings(state(NOW - 400 * DAY, null), NOW).map((w) => w.title)).toEqual(['Main: Claude sign-in token has stopped working'])
    expect(signInWarnings(state(null, NOW - 364.5 * DAY), NOW)[0]?.title).toBe('Work: Claude sign-in token stops working in 1 day')
    expect(signInWarnings(state(NOW, null), NOW)).toEqual([])
  })

  it('notifies at once, then at most once a day per account however often it checks', () => {
    vi.useFakeTimers({ now: NOW })
    const notify = vi.fn<(title: string, body: string) => void>()
    const stop = startSignInWarnings({ list: () => state(NOW - 360 * DAY, NOW - 355 * DAY) }, notify, () => Date.now())
    expect(notify.mock.calls.map((c) => c[0])).toEqual([
      'Main: Claude sign-in token stops working in 5 days', 'Work: Claude sign-in token stops working in 10 days',
    ])
    vi.advanceTimersByTime(12 * 60 * 60 * 1000)
    expect(notify).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(12 * 60 * 60 * 1000)
    expect(notify).toHaveBeenCalledTimes(4)
    stop()
    vi.advanceTimersByTime(3 * DAY)
    expect(notify).toHaveBeenCalledTimes(4)
  })
})
