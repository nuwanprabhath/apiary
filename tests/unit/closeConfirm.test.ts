import { describe, it, expect } from 'vitest'
import { asksBeforeClosing, type CloseAsk } from '../../src/main/windows/closeConfirm'

const base: CloseAsk = { quitting: false, remote: false, confirmed: false, setting: true, tabs: 2, pageAnswers: true }

describe('asksBeforeClosing', () => {
  it('asks before closing a window with two tabs or more', () => {
    expect(asksBeforeClosing(base)).toBe(true)
    expect(asksBeforeClosing({ ...base, tabs: 7 })).toBe(true)
  })

  it.each<[string, Partial<CloseAsk>]>([
    ['one tab', { tabs: 1 }],
    ['no tabs', { tabs: 0 }],
    ['the app quitting', { quitting: true }],
    ['a remote window', { remote: true }],
    ['a close already confirmed', { confirmed: true }],
    ['the setting off', { setting: false }],
    ['a page that cannot answer', { pageAnswers: false }],
  ])('closes at once for %s', (_, change) => {
    expect(asksBeforeClosing({ ...base, ...change })).toBe(false)
  })
})
