import { beforeAll, describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { HistorySuggestion } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { addProactiveFeatures } from './proactivePrivacy'

beforeAll(addProactiveFeatures)

const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)

const found: HistorySuggestion[] = [
  { id: 'h1', kind: 'rule', text: 'Retry timeouts', sessions: ['s1'], rule: { group: 'ciWrite', mode: 'act', scope: {}, evidence: { offerIds: [], actionIds: [] } } },
  { id: 'h2', kind: 'routine', text: 'Check the nightly', sessions: ['s2'], routine: { id: 'history-h2', name: 'Nightly', enabled: false, days: [1], time: '08:00', instructions: 'Look', allowsInvestigate: false } },
]

async function open() {
  const { fake } = await renderApp({ settings: { proactive: { ...PROACTIVE_DEFAULTS } }, historyScan: found })
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => el('proactive-history-scan-open') !== null)
  await userEvent.click(page.getByTestId('proactive-history-scan-open'))
  return fake
}

describe('Learn from my history', () => {
  it('shows the disclosure first, then the suggestions with their sessions', async () => {
    await open()
    expect(el('history-scan-disclosure')?.textContent).toContain('sends the topic summaries of your sessions to Anthropic once')
    expect(el('history-scan-item-h1')).toBeNull()
    await userEvent.click(page.getByTestId('history-scan-continue'))
    await until(() => el('history-scan-item-h1') !== null)
    expect(el('history-scan-session-s1')).not.toBeNull()
    expect(el('history-scan-session-s2')).not.toBeNull()
  })

  it('Keep saves only the ticked ones: a rule as suggested, a routine switched off', async () => {
    const fake = await open()
    await userEvent.click(page.getByTestId('history-scan-continue'))
    await until(() => el('history-scan-item-h2') !== null)
    await userEvent.click(page.getByTestId('history-scan-item-h2'))
    await userEvent.click(page.getByTestId('history-scan-keep'))
    await until(() => el('history-scan-dialog') === null)
    expect(fake.state.settings.proactive.rules).toHaveLength(0)
    expect(fake.state.settings.proactive.routines.find((r) => r.id === 'history-h2')).toMatchObject({ enabled: false })
  })

  it('Cancel keeps nothing', async () => {
    const fake = await open()
    await userEvent.click(page.getByTestId('history-scan-continue'))
    await until(() => el('history-scan-item-h1') !== null)
    await userEvent.click(page.getByTestId('history-scan-item-h1'))
    await userEvent.click(page.getByTestId('history-scan-cancel'))
    await until(() => el('history-scan-dialog') === null)
    expect(fake.state.settings.proactive.rules).toHaveLength(0)
  })
})
