import { describe, it } from 'vitest'
import type { StatusBarItem, StatusTone } from '@shared/domain/statusBar'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi } from './review'

const meter = (provider: 'claude' | 'antigravity', tone: StatusTone, text: string, short: string): StatusBarItem => ({
  pluginId: `${provider}-usage`, provider, id: 'usage', icon: 'gauge', text, short,
  title: `${provider} usage`, tone, action: { kind: 'panel' }, detail: [],
})

async function show(items: StatusBarItem[]): Promise<void> {
  await renderApp({ statusBar: items })
  await until(() => document.querySelectorAll('[data-testid^="status-item-"]').length === items.length)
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

  it('one that needs a sign-in, with no short text', async () => {
    await show([
      meter('claude', 'normal', '5h 12% · 7d 2%', '12%'),
      { pluginId: 'antigravity-usage', provider: 'antigravity', id: 'usage', icon: 'alert', text: 'Antigravity: sign in', title: 'Sign in', tone: 'normal', action: { kind: 'panel' }, detail: [] },
    ])
    await reviewUi('meters sign in')
  })
})
