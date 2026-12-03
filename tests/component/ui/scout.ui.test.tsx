import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { mouse, until } from '../helpers'
import { message, scoutStatus, withScout } from '../residentFixtures'
import { reviewUi } from './review'

const badge = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="resident-badge-scout"]')
const hoverCard = (): Element | null => document.querySelector('[data-testid="resident-hover-scout"]')
const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')
const hoverOpen = async (): Promise<void> => {
  const r = badge()!.getBoundingClientRect()
  await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 3)
  await until(() => hoverCard() !== null)
}
const FOUND = { pending: { count: 3, summary: '3 updates for you', items: ['#1412 (2)', '#1398'] } }

const FOR_YOU = [
  'Two tickets have comments for you.',
  '',
  '## For you',
  '- [#1412](https://gitlab.example/g/p/-/issues/1412) Export drops rows when the filter has a date',
  '  - alice: "@me which format should the export use, CSV or XLSX? I can start once you pick." (mentions you; asks you to pick the export format)',
  '  - bob: "Repro attached: it only happens after midnight UTC." (assigned to you; answers your question about the timing)',
  '- [#1398](https://gitlab.example/g/p/-/issues/1398) Sync skips records on a slow network',
  '  - carol: "This is blocked until the API change lands in 2.4." (you filed it; says your ticket is blocked)',
  '- and 4 other new comments on your tickets, nothing for you',
  '',
  '## Top picks',
  '1. [#1420](https://gitlab.example/g/p/-/issues/1420) Retry failed uploads (assigned, fix, S)',
  '   labelled for the current release; filed by a lead; small',
].join('\n')

/** Scout: the compass at work and having found something, its popup with a "For you" update, and its Settings card. */
describe('UI: Scout', () => {
  it('Scout syncing, hover card open', async () => {
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => badge() !== null)
    fake.emit('residentsChanged', [scoutStatus('working', { activity: 'Syncing tickets' })])
    await until(() => badge()?.querySelector('.resident-orb')?.getAttribute('data-phase') === 'fetch')
    await reviewUi('scout syncing', { widths: [620, 1000], open: hoverOpen })
  })

  it.each([22, 52])('Scout reading tickets with progress in a %i px bar, hover card open', async (px) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => badge() !== null)
    fake.emit('residentsChanged', [scoutStatus('working', {
      activity: 'Running tka sync sweep', progress: { label: 'Reading watched tickets', done: 128, total: 412, etaMs: 7 * 60_000 },
    })])
    await until(() => document.querySelector('[data-testid="resident-progress-bar"]') !== null)
    await reviewUi(`scout progress bar ${String(px)}`, { widths: [620, 1000], open: hoverOpen })
  })

  it.each([22, 52])('Scout found comments for you in a %i px bar, hover card open', async (px) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => badge() !== null)
    fake.emit('residentsChanged', [scoutStatus('idle', FOUND)])
    await until(() => document.querySelector('[data-testid="resident-pending"]') !== null)
    await reviewUi(`scout found bar ${String(px)}`, { widths: [620, 1000], open: hoverOpen })
  })

  it('Scout popup with a For you update', async () => {
    const { fake } = await renderApp({}, (f) => {
      withScout(f)
      f.state.residentHistory.set('scout', [{ ...message('user', 'Run one Scout cycle.') }, message('assistant', FOR_YOU)])
    })
    await until(() => badge() !== null)
    fake.emit('residentsChanged', [scoutStatus('idle', FOUND)])
    await userEvent.click(badge()!)
    await until(() => popup() !== null && (popup()?.textContent ?? '').includes('#1412'))
    await reviewUi('scout popup for you', { widths: [620, 1000], within: popup })
  })

  it('Scout\'s card in Settings → Residents', async () => {
    const { fake } = await renderApp({}, (f) => {
      withScout(f)
      f.state.settings = {
        ...f.state.settings,
        residents: f.state.settings.residents.map((c) => ({
          ...c, options: { project: 'https://gitlab.example/ternandsparrow/paratoo-fdcp', repoPath: '/Users/me/code/paratoo-fdcp', leads: 'lead1, lead2' },
        })),
      }
    })
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-residents'))
    await until(() => document.querySelector('[data-testid="resident-option-scout-leads"]') !== null)
    await reviewUi('scout settings card', { widths: [620, 1000] })
  })

  it('Scout\'s card: the Erase stored data button, then its question', async () => {
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-residents'))
    const erase = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="resident-action-scout-erase-data"]')
    await until(() => erase() !== null)
    erase()!.scrollIntoView({ block: 'center' })
    await reviewUi('scout erase button', { widths: [620, 1000] })
    await userEvent.click(erase()!)
    await until(() => document.querySelector('[data-testid="resident-confirm-dialog"]') !== null)
    await reviewUi('scout erase confirm', { widths: [620, 1000] })
  })
})
