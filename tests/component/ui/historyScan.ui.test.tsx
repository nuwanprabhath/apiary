import { beforeAll, describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { HistorySuggestion } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { addProactiveFeatures } from '../proactivePrivacy'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi, type UiWidth } from './review'

beforeAll(addProactiveFeatures)

const WIDTHS: UiWidth[] = [620, 1000]
const exists = (id: string): boolean => document.querySelector(`[data-testid="${id}"]`) !== null

const found: HistorySuggestion[] = [
  {
    id: 'h1', kind: 'rule', sessions: ['0a1b2c3d-1111', '4e5f6a7b-2222'],
    text: 'Retry the nightly job on the long-named project when it fails with a timeout, as you did eleven times last month',
    rule: { group: 'ciWrite', mode: 'act', scope: {}, evidence: { offerIds: [], actionIds: [] } },
  },
  {
    id: 'h2', kind: 'routine', sessions: ['8c9d0e1f-3333'], text: 'Look at the pipelines every weekday morning',
    routine: { id: 'history-h2', name: 'Pipelines', enabled: false, days: [1], time: '08:00', instructions: 'Look', allowsInvestigate: false },
  },
]

async function open(historyScan: HistorySuggestion[]): Promise<void> {
  const { fake } = await renderApp({ settings: { proactive: { ...PROACTIVE_DEFAULTS } }, historyScan })
  fake.emit('openSettingsDialog')
  await until(() => exists('settings-dialog'))
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => exists('proactive-history-scan-open'))
  await userEvent.click(page.getByTestId('proactive-history-scan-open'))
}

describe('UI: Learn from my history', () => {
  it('the disclosure', async () => {
    await open([])
    await reviewUi('history scan disclosure', { widths: WIDTHS })
  })

  it('the suggestions, one ticked', async () => {
    await open(found)
    await userEvent.click(page.getByTestId('history-scan-continue'))
    await until(() => exists('history-scan-item-h1'))
    await userEvent.click(page.getByTestId('history-scan-item-h1'))
    await reviewUi('history scan suggestions', { widths: WIDTHS })
  })

  it('nothing found', async () => {
    await open([])
    await userEvent.click(page.getByTestId('history-scan-continue'))
    await until(() => exists('history-scan-none'))
    await reviewUi('history scan empty', { widths: WIDTHS })
  })
})
