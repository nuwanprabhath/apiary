import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { must } from './must'

const PASTED = 'Luke [4:57 PM] @Andrew Tokmakoff @nuwan @Walid @Tom Antonic: I\'d like your input on the design for #3265 '
  + '(dummy Monitor submissions trickled into Monitor Test from our E2E captures). The review task is '
  + 'https://gitlab.com/group/project/-/work_items/3272. It lists six questions near the top, each with its options '
  + 'and a recommendation, and two for Tom (holding #2676, and extra capture data). Please answer in the ticket.'
const GITLAB = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' } as const

async function openPasted(): Promise<void> {
  await renderApp(
    { sessions: [{ sessionId: '00000000-0000-4000-8000-0000000000f7', title: PASTED, projectPath: '/fixture/repo-c' }] },
    (f) => { must(f.state.projects.find((p) => p.path === '/fixture/repo-c')).webLocation = GITLAB },
  )
  await userEvent.click(page.getByTestId('sidebar').getByText('Luke [4:57 PM]', { exact: false }).last())
  await expect.poll(() => document.querySelectorAll('[data-testid="session-title"] a.ref-link').length).toBe(2)
}

describe('a session titled with a long pasted message', () => {
  it('reads as one block of at most two lines, with its rename button in reach', async () => {
    await openPasted()
    const heading = page.getByTestId('session-title').element()
    const text = must(heading.querySelector<HTMLElement>('.session-title-text'))
    // `line-height: normal` is about 1.2 font sizes: two lines fit under three font sizes, three never do.
    const fontSize = parseFloat(getComputedStyle(text).fontSize)
    expect(text.getBoundingClientRect().height).toBeLessThan(3 * fontSize)
    // The links are inside the one text box, not columns of the heading's row.
    expect([...heading.children].filter((c) => c.tagName === 'A')).toHaveLength(0)
    const button = page.getByTestId('session-title-edit').element().getBoundingClientRect()
    expect(button.width).toBeGreaterThan(0)
    expect(button.right).toBeLessThanOrEqual(heading.getBoundingClientRect().right + 1)
    await userEvent.hover(heading)
    await userEvent.click(page.getByTestId('session-title-edit'))
    await expect.element(page.getByTestId('session-title-input')).toHaveValue(PASTED)
  })

  it('opens for renaming from the tab\'s right-click menu', async () => {
    await openPasted()
    await userEvent.click(page.getByTestId('session-tab').first(), { button: 'right' })
    await userEvent.click(page.getByTestId('tab-menu').getByRole('menuitem', { name: 'Rename…' }))
    const input = page.getByTestId('session-title-input')
    await expect.element(input).toHaveFocus()
    await userEvent.fill(input, 'Monitor Test dummy submissions #3265')
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => page.getByTestId('session-title').element().textContent).toContain('Monitor Test dummy submissions')
  })
})
