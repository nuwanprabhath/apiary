import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { openBySearch, sidebarSession, box, mouse, until } from './helpers'
import { FIXTURE_SESSIONS } from './fakeApiary'
import { asPtyId } from '@shared/domain/ids'
import { must } from './must'

describe('the terminal panes', () => {
  it('disables resume when the working directory is gone', async () => {
    await renderApp({
      sessions: FIXTURE_SESSIONS.map((s) => (
        s.title === 'Fix CSV export bug' ? { ...s, cwdExists: false } : s
      )),
    })
    await openBySearch('Fix CSV export bug')

    await expect.element(page.getByTestId('resume-button')).toBeDisabled()
    await expect.element(page.getByTestId('resume-button')).toHaveAttribute('data-cwd-exists', 'false')
  })

  it('names the views Chat and Terminal, and the button that starts one Resume in terminal', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    const label = (testId: string) => () => page.getByTestId(testId).query()?.textContent?.trim()
    await expect.poll(label('view-transcript')).toBe('Chat')
    await expect.poll(() => page.getByTestId('resume-button').query()?.getAttribute('aria-label')).toBe('Resume in terminal')

    await userEvent.click(page.getByTestId('resume-button'))
    await expect.poll(label('view-terminal')).toBe('Terminal')
  })

  it('a line feed moves the cursor straight down, as programs that draw the screen themselves expect', async () => {
    const { fake } = await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('resume-button'))
    await until(() => fake.callsTo('ptySnapshot').length > 0)
    const ptyId = asPtyId(must(fake.callsTo('ptySnapshot')[0])[0] as string)

    // Three characters, down one row, one more; then the terminal is asked where its cursor is.
    fake.emit('ptyData', ptyId, '\x1b[2J\x1b[Habc\nd\x1b[6n')

    const cursorAt = () => fake.callsTo('ptyWrite').map((args) => String(args[1])).filter((sent) => sent.endsWith('R'))
    await expect.poll(cursorAt).toEqual(['\x1b[2;5R'])
  })

  // Regression test: dragging the resizer is a mousedown-then-mousemove-over-page-content
  // sequence, which — with nothing to stop it — the browser treats exactly like a click-drag text
  // selection, highlighting whatever surrounding text (the session title, "Hide shell", etc.) the
  // cursor passes over during the drag. `preventDefault()` on mousedown plus a `user-select: none`
  // class for the duration of the drag closes this off.
  it('dragging the bottom-pane resizer does not select surrounding page text', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('shell-toggle'))
    await expect.element(page.getByTestId('terminal-shell')).toBeVisible()

    const resizer = page.getByTestId('bottom-resizer')
    const b = box(resizer)
    const startX = b.x + b.width / 2
    const startY = b.y + b.height / 2

    await mouse.move(startX, startY)
    await mouse.down()
    // Drag up and across, passing directly over the session title text above the resizer.
    await mouse.move(startX - 100, startY - 150, 15)
    await mouse.move(startX, startY - 40, 15)

    const selectedText = window.getSelection()?.toString() ?? ''
    await mouse.up()

    expect(selectedText).toBe('')
  })
})
