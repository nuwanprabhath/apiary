import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { expectConsoleError } from './setup'
import { clickRowAction, stays, until } from './helpers'

/** How a call of a remote window rejects once its connection is gone, as the preload hands it on. */
const lost = (channel: string): Promise<never> =>
  Promise.reject(new Error(`Error invoking remote method 'apiary:${channel}': Error: Disconnected from work-box`))
const REFUSED = (theirs: string, ours: string): string => `work-box.example runs Apiary ${theirs}; this machine runs ${ours}. Update one of them.`
const toasts = (): string[] => [...document.querySelectorAll('[data-testid="notification"]')].map((n) => n.textContent)
const banner = (): string => document.querySelector('[data-testid="remote-banner"]')?.textContent ?? ''

function asRemoteWindow(): void { history.replaceState(null, '', `${location.pathname}?chrome=custom&remote=work-box`) }
afterEach(() => { history.replaceState(null, '', location.pathname) })

describe('a remote window whose connection is lost', () => {
  it('puts no error over the banner for a call that failed with the connection, and still reports any other', async () => {
    expectConsoleError(/Disconnected from work-box|A_REAL_FAULT/)
    asRemoteWindow()
    const { fake } = await renderApp()
    fake.emit('remoteStatus', { state: 'disconnected', host: 'work-box' })
    void lost('library-state')
    await stays(() => toasts().length === 0, 200, 'no notification for the lost connection')
    void Promise.reject(new Error('A_REAL_FAULT'))
    await until(() => toasts().length > 0)
    expect(toasts()).toEqual([expect.stringContaining('Unexpected error: A_REAL_FAULT')])
  })

  it('an ordinary window reports the same words: there is no banner to say them', async () => {
    expectConsoleError(/Disconnected from work-box/)
    await renderApp()
    void lost('library-state')
    await until(() => toasts().length > 0)
    expect(toasts()).toEqual([expect.stringContaining('Unexpected error: Disconnected from work-box')])
  })

  it('a pin that failed while disconnected leaves nothing unhandled, and the next one after the reconnect is kept', async () => {
    asRemoteWindow()
    const { fake } = await renderApp({ library: {} })
    await until(() => document.querySelectorAll('[data-testid="session-item"]').length === 4)
    fake.override('setLibraryState', () => lost('set-library-state'))
    fake.override('libraryState', () => lost('library-state'))
    await clickRowAction('Worktree session', 'pin-session-button')
    // An unhandled rejection fails this test in `setup.ts`.
    await stays(() => toasts().length === 0, 200, 'no notification for the failed pin')
    fake.restore('setLibraryState')
    fake.restore('libraryState')
    await clickRowAction('Fix CSV export bug', 'pin-session-button')
    await until(() => fake.state.library.state.pinned.length > 0)
    expect(fake.state.library.state.pinned).toEqual([fake.state.sessions.find((x) => x.title === 'Fix CSV export bug')?.sessionId])
  })
})

describe('the banner when the two machines run different versions', () => {
  it('says which version each runs and to update this machine when it is the older one', async () => {
    asRemoteWindow()
    const { fake } = await renderApp()
    fake.emit('remoteStatus', { state: 'disconnected', host: 'work-box', message: REFUSED('1.122.1', '1.121.0') })
    await until(() => banner().includes('work-box now runs Apiary 1.122.1 and this machine runs 1.121.0.'))
    await expect.element(page.getByTestId('remote-banner-message')).toHaveTextContent('Update Apiary on this machine to reconnect.')
    expect(banner()).not.toContain('Disconnected')
  })

  it('names the other machine when that is the older one, and says so too after Reconnect was refused', async () => {
    asRemoteWindow()
    const { fake } = await renderApp()
    fake.emit('remoteStatus', { state: 'disconnected', host: 'work-box', message: 'The connection dropped.' })
    await until(() => banner().includes('The connection dropped.'))
    fake.state.remoteConnectError = REFUSED('1.120.0', '1.121.0')
    await userEvent.click(page.getByTestId('remote-reconnect'))
    await until(() => banner().includes('work-box runs Apiary 1.120.0 and this machine runs 1.121.0.'))
    await expect.element(page.getByTestId('remote-banner-message')).toHaveTextContent('Update Apiary on work-box to reconnect.')
  })
})
