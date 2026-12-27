import { describe, it } from 'vitest'
import type { StatusBarItem, StatusTone } from '@shared/domain/statusBar'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi } from './review'

const meter = (provider: 'claude' | 'antigravity', tone: StatusTone, text: string, short: string): StatusBarItem => ({
  pluginId: `${provider}-usage`, provider, id: 'usage', icon: 'gauge', text, short,
  title: `${provider} usage`, tone, action: { kind: 'panel' }, detail: [],
})

const REFRESH: StatusBarItem = {
  pluginId: 'claude-usage', provider: 'claude', id: 'refresh', icon: 'refresh', text: '', title: 'Refresh Claude usage now',
  tone: 'normal', action: { kind: 'refresh' }, detail: [],
}

const HOUR = 60 * 60 * 1000
const soon = Date.now() + 2 * HOUR
const later = Date.now() + 80 * HOUR

/** As main sends them: one of several Claude accounts at ease, and another agent near its weekly limit. */
const AS_SENT: StatusBarItem[] = [
  { ...meter('claude', 'normal', 'Personnel · 5h 12% (11:40 am) · 7d 42%', '42%'), account: 'Personnel',
    meters: [{ label: '5h', percent: 12, tone: 'normal', resetsAt: soon }, { label: '7d', percent: 42, tone: 'normal', resetsAt: later }] },
  { ...meter('antigravity', 'warning', 'Weekly 90% (wed 7:29 pm)', '90%'),
    meters: [{ label: '5h', percent: 3, tone: 'normal', resetsAt: soon + HOUR }, { label: '7d', percent: 90, tone: 'warning', resetsAt: later }] },
]
const URGENT: StatusBarItem[] = [
  { ...meter('claude', 'danger', '5h 100% (11:40 am) · 7d 81%', '100%'), stale: true,
    meters: [{ label: '5h', percent: 100, tone: 'danger', resetsAt: soon }, { label: '7d', percent: 81, tone: 'warning', resetsAt: later }] },
  { ...meter('antigravity', 'normal', 'Weekly 0%', '0%'), meters: [{ label: '7d', percent: 0, tone: 'normal' }] },
]
const SIGN_IN: StatusBarItem = {
  pluginId: 'antigravity-usage', provider: 'antigravity', id: 'usage', icon: 'alert', text: 'Antigravity: sign in', title: 'Sign in', tone: 'normal', action: { kind: 'panel' }, detail: [],
}
const SIZES = [{ size: 'compact', px: 22 }, { size: 'comfortable', px: 34 }, { size: 'tall', px: 52 }, { size: 'tallest', px: 64 }]

async function show(items: StatusBarItem[]): Promise<void> {
  await renderApp({ statusBar: items })
  await until(() => document.querySelectorAll('[data-testid^="status-item-"]').length === items.filter((i) => i.action.kind !== 'refresh').length)
}

describe('UI: several meters in the status bar', () => {
  it('two meters at ease', async () => {
    await show([
      meter('claude', 'normal', '5h 12% (2:20 pm) · 7d 2%', '12%'),
      meter('antigravity', 'normal', 'Five Hour 8% (3:10 pm)', '8%'),
    ])
    await reviewUi('meters two')
  })

  it('a warning and a danger, one of them stale', async () => {
    await show([
      meter('claude', 'warning', '5h 91% (2:20 pm) · 7d 40%', '91%'),
      { ...meter('antigravity', 'danger', 'Weekly 100% (Wed 3:10 pm)', '100%'), stale: true },
    ])
    await reviewUi('meters urgent')
  })

  it.each(SIZES)('with their limits, $size', async ({ size, px }) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    await show([...AS_SENT, REFRESH])
    await reviewUi(`meters limits ${size}`)
  })

  it.each(SIZES)('one agent alone, $size', async ({ size, px }) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    await show(AS_SENT.slice(0, 1))
    await reviewUi(`meters alone ${size}`)
  })

  it('at their limit, one stale and being refreshed', async () => {
    localStorage.setItem('apiary.statusBarHeight', '52')
    await renderApp({ statusBar: [...URGENT, { ...REFRESH, busy: true }] })
    await until(() => document.querySelectorAll('[data-metered]').length === 2)
    await reviewUi('meters limits urgent')
  })

  it('limits over one that needs a sign-in', async () => {
    localStorage.setItem('apiary.statusBarHeight', '34')
    await show([...AS_SENT.slice(0, 1), SIGN_IN])
    await reviewUi('meters limits sign in')
  })

  it('one that needs a sign-in, with no short text', async () => {
    await show([
      meter('claude', 'normal', '5h 12% · 7d 2%', '12%'),
      { pluginId: 'antigravity-usage', provider: 'antigravity', id: 'usage', icon: 'alert', text: 'Antigravity: sign in', title: 'Sign in', tone: 'normal', action: { kind: 'panel' }, detail: [] },
    ])
    await reviewUi('meters sign in')
  })
})
