import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { REGENT_KIND } from '@shared/domain/residents'
import type { ResidentConfig } from '@shared/domain/residents'
import { MAIN_ACCOUNT_ID } from '@shared/domain/accounts'
import { asAccountId } from '@shared/domain/ids'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import type { FakeApiary } from '../fakeApiary'
import { deskConfig, mrDeskStatus, regentStatus, withDeskFields } from '../residentFixtures'
import { reviewUi, type UiWidth } from './review'

const regent: ResidentConfig = {
  id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, model: 'sonnet', digestModel: 'haiku',
  schedule: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }, pauseAboveUsagePercent: 70, permissionMode: 'auto', digestLookback: null, options: {}, cycleEveryMinutes: null,
}
const WIDTHS: UiWidth[] = [620, 1000]

async function openResidents(residents: ResidentConfig[], arrange?: (fake: FakeApiary) => void): Promise<Awaited<ReturnType<typeof renderApp>>> {
  const app = await renderApp({ settings: { residents } }, arrange)
  app.fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => document.querySelector('[data-testid="residents-section"]') !== null)
  return app
}

/** Settings → Residents: the empty section, a card mid-digest, and a long name on an overnight range. */
describe('UI: Settings → Residents', () => {
  it('residents: digest and cycle paused for consent', async () => {
    const { fake } = await openResidents([regent, deskConfig({ project: 'a/b', repoPath: '/x' })])
    fake.emit('residentsChanged', [
      { id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, state: 'idle', activity: null, phase: null, progress: null, onDuty: true,
        appearance: { glyph: 'bee', palette: 'gold', animation: 'halo' }, digest: null, digestPaused: 'consent', usageGap: null, attention: null, pending: null,
        permissions: [], quickActions: [], setupNeeded: null, hasTickets: false, cycle: null, refusals: [] },
      mrDeskStatus('idle', { cycle: { everyMinutes: 15, nextAt: null, running: false, paused: 'consent' } }),
    ])
    await until(() => document.querySelector('[data-testid="resident-digest-paused-regent"]') !== null)
    await reviewUi('residents paused for consent', { widths: WIDTHS })
  })

  it('residents: no usage reading to pause at', async () => {
    const { fake } = await openResidents([regent])
    fake.emit('residentsChanged', [{ ...regentStatus('idle'), usageGap: 'too-old' }])
    await until(() => document.querySelector('[data-testid="resident-usage-gap-regent"]') !== null)
    await reviewUi('residents no usage reading', {
      widths: WIDTHS,
      open: () => { document.querySelector('[data-testid="resident-usage-gap-regent"]')?.scrollIntoView({ block: 'center' }); return Promise.resolve() },
    })
  })

  it('residents: empty with Add Regent', async () => {
    await openResidents([])
    await reviewUi('residents empty', { widths: WIDTHS })
  })

  it('residents: the MR desk with Check every and the next check', async () => {
    const now = new Date()
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 45).getTime()
    await openResidents([deskConfig({ project: 'ternandsparrow/paratoo-fdcp', repoPath: '/code/paratoo' })], (f) => { f.state.residentNextCycle.set('mr-desk', next) })
    await until(() => document.querySelector('[data-testid="resident-next-check-mr-desk"]') !== null)
    document.querySelector('[data-testid="resident-cycle-mr-desk"]')!.scrollIntoView({ block: 'center' })
    await reviewUi('residents mr desk check every', { widths: WIDTHS })
  })

  it('residents: one card mid-digest', async () => {
    const { fake } = await openResidents([regent])
    fake.emit('residentsChanged', [{
      id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, state: 'working', activity: 'Reading', phase: null, progress: null, onDuty: true,
      appearance: { glyph: 'bee', palette: 'gold', animation: 'halo' }, digest: { done: 612, total: 840 }, digestPaused: null, usageGap: null, attention: null, pending: null, permissions: [], quickActions: [], setupNeeded: null, hasTickets: false, cycle: null, refusals: [],
    }])
    await until(() => (document.body.textContent ?? '').includes('Digested 612 of 840 sessions'))
    await reviewUi('residents mid-digest', { widths: WIDTHS })
  })

  it('residents: the MR desk option fields and Regent with a custom lookback', async () => {
    await openResidents(
      [{ ...regent, digestLookback: { amount: 45, unit: 'days' } }, deskConfig({ clone: '/Users/me/src/clients/very-long-group-name/merge-request-desk-clone' })],
      withDeskFields,
    )
    await until(() => document.querySelector('[data-testid="resident-option-mr-desk-project"]') !== null)
    await reviewUi('residents desk options and custom lookback', { widths: WIDTHS })
  })

  it('residents: overnight range, long name, custom model', async () => {
    await openResidents([{
      ...regent, name: 'Chief of Staff to the Whole Hive of Sessions', model: 'claude-custom-9',
      schedule: { days: [0, 6], start: '22:00', end: '06:30' },
    }])
    await reviewUi('residents overnight long name', { widths: WIDTHS })
  })

  it('residents: the other-accounts switch, off and on, with two accounts', async () => {
    const two = (f: FakeApiary): void => {
      f.state.accounts = {
        accounts: [
          { id: MAIN_ACCOUNT_ID, label: 'Main', email: 'someone@example.test', isMain: true, signIn: null },
          { id: asAccountId('work'), label: 'Work account with a rather long label', email: null, isMain: false, signIn: null },
        ],
        defaultId: MAIN_ACCOUNT_ID,
      }
    }
    await openResidents([regent], two)
    await until(() => document.querySelector('[data-testid="resident-read-other-accounts"]') !== null)
    await reviewUi('residents other accounts off', { widths: WIDTHS })
    await userEvent.click(page.getByRole('switch', { name: 'Let residents read sessions from your other Claude accounts' }))
    await until(() => document.querySelector('[data-testid="resident-read-other-accounts"] [aria-checked="true"]') !== null)
    await reviewUi('residents other accounts on', { widths: WIDTHS })
  })
})
