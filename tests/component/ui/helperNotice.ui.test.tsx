import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { must } from '../must'
import { arrangeProviders } from '../providersKit'
import { withRegent } from '../residentFixtures'
import type { FakeApiary } from '../fakeApiary'
import { reviewUi } from './review'

const q = (testId: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const claudeGone = (fake: FakeApiary): void => { arrangeProviders(fake, { claude: { readiness: 'not-found' } }) }

async function openSettings(fake: FakeApiary, section: string, marker: string): Promise<void> {
  if (q('settings-dialog') === null) fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  await userEvent.click(page.getByTestId(`settings-nav-${section}`))
  await until(() => q(marker) !== null)
}

/** Each state of an agent that cannot run, or has not been looked for yet. */
describe('UI: an agent that is not ready', () => {
  it('the settings sections that need Claude', async () => {
    const { fake } = await renderApp({}, claudeGone)
    for (const section of ['themes', 'pets', 'residents', 'slack']) {
      await openSettings(fake, section, `${section}-section`)
      await until(() => q('helper-notice') !== null)
      await reviewUi(`claude not found in ${section} settings`)
    }
  })

  it('the providers section, Claude not found and another still being looked for', async () => {
    const { fake } = await renderApp({}, (f) => {
      arrangeProviders(f, { claude: { readiness: 'not-found' }, antigravity: { enabled: true, readiness: 'checking' } })
      f.override('providersProbe', () => new Promise(() => {}))
    })
    await openSettings(fake, 'providers', 'providers-section')
    await reviewUi('providers not found and checking')
  })

  it('the new-worktree dialog with no agent that can start', async () => {
    await renderApp({}, claudeGone)
    const row = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
      .find((t) => t.querySelector('.project-label')?.textContent === 'repo-c')?.closest<HTMLElement>('.project-row-wrap')
    await userEvent.click(must(row?.querySelector<HTMLElement>('[data-testid="new-session-button"]')))
    await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
    await until(() => q('helper-notice') !== null)
    await reviewUi('new worktree with claude not found')
  })

  it('a resident’s popup', async () => {
    await renderApp({}, (f) => { withRegent(f); claudeGone(f) })
    await until(() => q('resident-badge-regent') !== null)
    await userEvent.click(must(q('resident-badge-regent')))
    await until(() => q('resident-setup') !== null)
    await reviewUi('resident popup with claude not found')
  })
})
