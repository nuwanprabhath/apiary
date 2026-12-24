import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { hoverWhenStill, sidebarSession, until } from '../helpers'
import { must } from '../must'
import { reviewUi } from './review'

/** The open session's row with the pointer on the row below it, and keyboard focus on the shell bar's first button. */
describe('UI: neighbouring rows and the focus ring', () => {
  it('two filled rows stand apart, and the ring shows whole', async () => {
    await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession('Worktree session'))
    const filled = (): DOMRect[] => [...document.querySelectorAll('.session-row-wrap, .project-row-wrap')]
      .filter((r) => getComputedStyle(r).backgroundColor !== 'rgba(0, 0, 0, 0)').map((r) => r.getBoundingClientRect())
    const folderBelow = (): Element => must([...document.querySelectorAll('.project-row-wrap')].find((r) => r.textContent.includes('work-a')))
    await reviewUi('open row beside the row under the pointer', {
      widths: [620, 1000],
      open: async () => {
        await userEvent.keyboard('{Shift}')
        must(document.querySelector<HTMLElement>('[data-testid="shell-toggle"]')).focus()
        const below = folderBelow()
        await hoverWhenStill(below)
        await until(() => filled().length === 2)
        const [a, b] = filled()
        expect(must(b).top - must(a).bottom).toBeGreaterThanOrEqual(2)
      },
      // Left there, the pointer opens the folder's hover card, which carries the row's name too.
      close: async () => {
        await userEvent.unhover(folderBelow())
        await until(() => document.querySelector('[data-testid="folder-hover-card"]') === null)
      },
    })
  })
})
