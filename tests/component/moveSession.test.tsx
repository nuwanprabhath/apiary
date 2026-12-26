import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { must } from './must'
import { withProviders } from './providerFixtures'

/** A project's folder row in the tree, by its own label. */
function folderRow(label: string): HTMLElement {
  const toggle = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === label)
  const wrap = toggle?.closest<HTMLElement>('.project-row-wrap')
  if (wrap === null || wrap === undefined) throw new Error(`no project row for "${label}"`)
  return wrap
}

describe('moving a session by drag', () => {
  it('a live session refuses to be dropped', async () => {
    // `moveSession` is refused outright while the session is live, the same rule
    // `AppService.moveSession` enforces in the real app (a running pty cannot be asked to change
    // the directory a whole process tree is rooted in) — the fake models the refusal by override,
    // since the fake's own `moveSession` has no liveness of its own to check.
    const { fake } = await renderApp()
    fake.override('moveSession', async () => {
      throw new Error('This session is still running — stop it before moving it to another worktree.')
    })

    await userEvent.dragAndDrop(sidebarSession('Fix CSV export bug'), page.elementLocator(folderRow('repo-c-wt')))
    await expect.element(page.getByTestId('move-session-dialog')).toBeVisible()
    await userEvent.click(page.getByTestId('move-session-confirm'))
    await expect.element(page.getByText(/still running/i)).toBeVisible()
  })

  it('asks again when Apiary cannot tell whether it runs elsewhere, and then moves it', async () => {
    const { fake } = await renderApp()
    fake.state.notChecked = 'This computer has no "ps" command.'
    await userEvent.dragAndDrop(sidebarSession(STD.csv.title), page.elementLocator(folderRow('repo-c-wt')))
    await userEvent.click(page.getByTestId('move-session-confirm'))
    await expect.element(page.getByTestId('not-checked-dialog')).toMatchTextContent('This computer has no "ps" command.')
    await userEvent.click(page.getByTestId('not-checked-anyway'))
    await until(() => fake.callsTo('moveSession').length === 2)
    const [[, toPath], again] = fake.callsTo('moveSession') as [[string, string], unknown]
    expect(again).toEqual([STD.csv.id, toPath, true])
    expect(fake.state.sessions.find((s) => s.sessionId === STD.csv.id)?.projectPath).toBe(toPath)
    await expect.element(page.getByTestId('not-checked-dialog')).not.toBeInTheDocument()
  })

  it('a session of an agent that cannot move one is not picked up, and Claude\'s beside it still is', async () => {
    await renderApp({}, withProviders({}, { antigravity: [STD.switcher.id] }))
    const row = (title: string): Element => must(sidebarSession(title).element().closest('.session-row-wrap'))
    await until(() => row(STD.switcher.title).querySelector('.provider-badge') !== null)
    expect(row(STD.switcher.title).getAttribute('draggable')).toBe('false')
    await userEvent.dragAndDrop(sidebarSession(STD.switcher.title), page.elementLocator(folderRow('repo-c-wt')))
    await expect.element(page.getByTestId('move-session-dialog')).not.toBeInTheDocument()
    await userEvent.dragAndDrop(sidebarSession(STD.csv.title), page.elementLocator(folderRow('repo-c-wt')))
    await expect.element(page.getByTestId('move-session-dialog')).toBeVisible()
  })

  it('Escape cancels the move confirmation (UI-25 — this dialog had no Escape handler at all)', async () => {
    await renderApp()
    await userEvent.dragAndDrop(sidebarSession('Fix CSV export bug'), page.elementLocator(folderRow('repo-c-wt')))
    await expect.element(page.getByTestId('move-session-dialog')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('move-session-dialog')).not.toBeInTheDocument()
  })
})
