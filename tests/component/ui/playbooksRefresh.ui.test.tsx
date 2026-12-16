import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { sidebarSession, until } from '../helpers'
import { MAINTAINER_PLAYBOOKS, PARATOO } from '../playbookFixtures'
import { reviewUi } from './review'

const SESSION = 'bbbbbbbb-3333-4333-8333-bbbbbbbbbbbb'

describe('UI: the playbooks chip menu', () => {
  it('Refresh playbooks while it runs', async () => {
    const { fake } = await renderApp({
      settings: { transcriptChat: true },
      playbooks: MAINTAINER_PLAYBOOKS,
      sessions: [{ sessionId: SESSION, title: 'Field app export', projectPath: '/fixture/work-a', gitBranch: 'main', messages: [] }],
    }, (f) => { f.state.playbookSessions.set(SESSION, { project: PARATOO, launchedWith: false }) })
    await userEvent.click(sidebarSession('Field app export'))
    await until(() => document.querySelector('[data-testid="playbooks-chip"]') !== null)
    await userEvent.click(page.getByTestId('playbooks-chip'))
    await until(() => document.querySelector('[data-testid="playbooks-menu"]') !== null)
    const real = fake.state
    fake.override('playbooksSessionInfo', async (_id, fresh) => {
      if (fresh === true) await new Promise<void>(() => undefined)
      return { launchedWith: false, project: PARATOO, playbooks: real.playbooks.slice(0, 2).map((p) => ({ id: p.id, name: p.name, mode: p.mode })), paused: false, lastFollowed: null }
    })
    await userEvent.click(page.getByTestId('playbooks-refresh'))
    await until(() => document.querySelector('[data-testid="playbooks-refresh"]')?.getAttribute('aria-busy') === 'true')
    await reviewUi('playbooks refresh busy', {
      widths: [900, 1400],
      // A resize closes the menu; the refresh is still pending when it opens again. In the 620 px
      // window the chip gives way to the composer's overflow, so there is no menu to show.
      open: async () => {
        if (document.querySelector('[data-testid="playbooks-menu"]') !== null) return
        const chip = document.querySelector<HTMLElement>('[data-testid="playbooks-chip"]')
        if (chip?.checkVisibility() !== true) return
        chip.click()
        await until(() => document.querySelector('[data-testid="playbooks-refresh"]')?.getAttribute('aria-busy') === 'true')
      },
      close: async () => { await userEvent.keyboard('{Escape}') },
    })
  })
})
