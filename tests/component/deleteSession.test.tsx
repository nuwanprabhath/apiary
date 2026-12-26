import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { withProviders } from './providerFixtures'
import { renderApp } from './renderApp'
import { sidebarSession, sessionRow, clickRowAction, until } from './helpers'

describe('deleting a session', () => {
  it('cancelling the delete confirmation leaves the session untouched', async () => {
    await renderApp()
    await clickRowAction('Fix CSV export bug', 'delete-session-button')
    await expect.element(page.getByTestId('delete-session-dialog')).toMatchTextContent('from File > Import Sessions.')
    await userEvent.click(page.getByTestId('delete-session-cancel'))

    await expect.element(page.getByTestId('delete-session-dialog')).not.toBeInTheDocument()
    await expect.element(sidebarSession('Fix CSV export bug')).toBeVisible()
  })

  it('says so when the session\'s agent runs somewhere and does not say what it has open, and still removes it', async () => {
    const { fake } = await renderApp({}, withProviders({}, { antigravity: [STD.switcher.id] }))
    fake.state.unnamedPrograms.add('antigravity')
    const note = page.getByTestId('delete-session-may-be-open')
    // Another agent's session is in no doubt.
    await clickRowAction(STD.csv.title, 'delete-session-button')
    await until(() => fake.callsTo('mayBeOpenElsewhere').length === 1)
    await expect.element(note).not.toBeInTheDocument()
    await userEvent.click(page.getByTestId('delete-session-cancel'))

    await clickRowAction(STD.switcher.title, 'delete-session-button')
    await expect.element(note).toMatchTextContent('Antigravity is also running somewhere else, and does not say which conversation it has open.')
    await userEvent.click(page.getByTestId('delete-session-confirm'))
    await until(() => fake.callsTo('removeSession').length === 1)
    expect(fake.callsTo('removeSession')).toEqual([[STD.switcher.id]])
  })

  it('asks again when Apiary cannot tell whether it runs elsewhere, and removes it only for the person who says so', async () => {
    const { fake } = await renderApp()
    fake.state.notChecked = 'This computer has no "ps" command.'
    const dialog = page.getByTestId('not-checked-dialog')
    const remove = async (): Promise<void> => {
      await clickRowAction(STD.csv.title, 'delete-session-button')
      await userEvent.click(page.getByTestId('delete-session-confirm'))
      await expect.element(dialog).toMatchTextContent('This computer has no "ps" command.')
    }
    await remove()
    await userEvent.click(page.getByTestId('not-checked-cancel'))
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(sidebarSession(STD.csv.title)).toBeVisible()

    await remove()
    await userEvent.click(page.getByTestId('not-checked-anyway'))
    await expect.element(sidebarSession(STD.csv.title)).not.toBeInTheDocument()
    expect(fake.callsTo('removeSession')).toEqual([[STD.csv.id], [STD.csv.id], [STD.csv.id, true]])
  })

  it('deleting the currently-selected session clears the selection', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await expect.element(page.getByTestId('session-title')).toMatchTextContent('Fix CSV export bug')

    await clickRowAction('Fix CSV export bug', 'delete-session-button')
    await userEvent.click(page.getByTestId('delete-session-confirm'))

    await expect.element(page.getByTestId('content-empty')).toBeVisible()
  })

  it('the delete button does not select the session it belongs to', async () => {
    await renderApp()
    const row = await sessionRow('Fix CSV export bug')
    await userEvent.hover(row)
    await clickRowAction('Fix CSV export bug', 'delete-session-button')
    // The confirmation dialog opened (proving the click landed), but the session behind it must
    // not have also been selected as a side effect of the click bubbling.
    await expect.element(page.getByTestId('delete-session-dialog')).toBeVisible()
    await userEvent.click(page.getByTestId('delete-session-cancel'))
    await expect.element(page.getByTestId('content-empty')).toBeVisible()
  })
})
