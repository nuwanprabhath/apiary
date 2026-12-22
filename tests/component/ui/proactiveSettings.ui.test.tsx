import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { LearnedRule } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi, type UiWidth } from './review'


const WIDTHS: UiWidth[] = [620, 1000]

const rule: LearnedRule = {
  id: 'r1', group: 'ciWrite', mode: 'act', scope: { project: 'group/a-rather-long-project-name', scheduleId: 12, failureKind: 'offlineFlake' },
  source: 'suggested', createdAt: 1, evidence: { offerIds: ['o1', 'o2', 'o3'], actionIds: ['a1'] },
}

async function open(proactive: Partial<ProactiveSettings>, agentTokenSet = false): Promise<void> {
  const { fake } = await renderApp({ settings: { proactive: { ...PROACTIVE_DEFAULTS, ...proactive } }, proactive: { agentTokenSet } })
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => document.querySelector('[data-testid="proactive-section"]') !== null)
}

/** The holiday control sits low in the Hours card, below the first screen of the section. */
const showHoliday = async (): Promise<void> => {
  document.querySelector('[data-testid="proactive-away-from"]')?.scrollIntoView({ block: 'center' })
  await Promise.resolve()
}

const showStatus = async (): Promise<void> => {
  document.querySelector('[data-testid="proactive-status-card"]')?.scrollIntoView({ block: 'center' })
  await Promise.resolve()
}

describe('UI: Settings → Regent → Proactive', () => {
  it('proactive on, with a learned rule, both routines and away detection', async () => {
    await open({
      enabled: true, shadow: false, rules: [rule], awayDetection: { enabled: true, awayAfterMinutes: 30, lockCountsAsAway: true },
      routines: PROACTIVE_DEFAULTS.routines.map((r) => ({ ...r, enabled: true })),
    }, true)
    await reviewUi('proactive settings on', { widths: WIDTHS })
  })

  it('proactive off, nothing learned, token not set, away detection off', async () => {
    await open({})
    await reviewUi('proactive settings off', { widths: WIDTHS })
  })

  it('a holiday set', async () => {
    await open({ away: { from: '2026-12-18', to: '2027-01-04' } })
    await reviewUi('proactive holiday set', { widths: WIDTHS, open: showHoliday })
  })

  it('a holiday whose end is before its start shows the error', async () => {
    await open({})
    await userEvent.fill(page.getByTestId('proactive-away-from'), '2026-12-18')
    await userEvent.fill(page.getByTestId('proactive-away-to'), '2026-12-10')
    await until(() => document.querySelector('[data-testid="proactive-away-error"]') !== null)
    await reviewUi('proactive holiday invalid', { widths: WIDTHS, open: showHoliday })
  })

  it('no status commands yet', async () => {
    await open({})
    await reviewUi('proactive status commands empty', { widths: WIDTHS, open: showStatus })
  })

  it('status commands, one of them long', async () => {
    await open({ statusCommands: [
      { name: 'disk-space', command: 'df -h' },
      { name: 'a-name-as-long-as-a-name-is-allowed-tobe', command: `/Users/someone/bin/runner-report.sh --project "group/a rather long project name" --format=short --since=yesterday /srv/${'very-long-folder-name-'.repeat(6)}end` },
    ] })
    await reviewUi('proactive status commands filled', { widths: WIDTHS, open: showStatus })
  })

  it('a status command with a pipe shows why it is not saved', async () => {
    await open({ statusCommands: [{ name: 'disk-space', command: 'df -h' }] })
    await userEvent.fill(page.getByTestId('proactive-status-name'), 'errors')
    await userEvent.fill(page.getByTestId('proactive-status-command'), 'tail -n 200 /var/log/system.log | grep error')
    await userEvent.click(page.getByTestId('proactive-status-add'))
    await until(() => document.querySelector('[data-testid="proactive-status-error"]') !== null)
    await reviewUi('proactive status commands invalid', { widths: WIDTHS, open: showStatus })
  })

  it('the consent dialog with five boxes, one ticked', async () => {
    await open({})
    await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
    await until(() => document.querySelector('[data-testid="proactive-consent-dialog"]') !== null)
    await userEvent.click(page.getByTestId('proactive-consent-proactiveRegent'))
    await reviewUi('proactive consent dialog', { widths: WIDTHS })
  })
})
