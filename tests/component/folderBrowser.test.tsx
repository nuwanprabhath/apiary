import type { JSX } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asPtyId } from '@shared/domain/ids'
import type { NewSessionInfo } from '@shared/domain/session'
import { useFolderBrowserRequest } from '../../src/renderer/features/folderBrowser'
import { NotificationProvider } from '../../src/renderer/ui/notifications'
import { renderApp } from './renderApp'
import { mountUi } from './mountUi'
import type { FakeApiary } from './fakeApiary'
import { withProviders } from './providerFixtures'
import { expectConsoleError } from './setup'
import { until } from './helpers'

async function rightClick(el: Element): Promise<void> {
  const { x, y, width, height } = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2,
  }))
}

const rows = (): string[] => [...document.querySelectorAll('[data-testid="folder-row"]')].map((r) => r.textContent.trim())
const crumbs = (): string => document.querySelector('[data-testid="folder-crumbs"]')?.textContent ?? ''
const row = (name: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>('[data-testid="folder-row"]')].find((r) => r.textContent.trim() === name)
  if (found === undefined) throw new Error(`no row ${name}`)
  return found
}

/** Mounts as main opens a remote window (`remote=<host>` in the URL), then asks for "New session in a folder…". */
async function openBrowser(remote: boolean, arrange?: (fake: FakeApiary) => void): ReturnType<typeof renderApp> {
  if (remote) history.replaceState(null, '', `${location.pathname}?chrome=custom&remote=work-box`)
  const mounted = await renderApp({}, arrange)
  await until(() => document.querySelector('.project-row-wrap[data-depth="0"]') !== null)
  const first = document.querySelector('.project-row-wrap[data-depth="0"]')
  if (first === null) throw new Error('no project row')
  await rightClick(first)
  await userEvent.click(page.getByTestId('context-menu-new-group'))
  await userEvent.keyboard('{Enter}')
  await userEvent.click(page.getByTestId('group-new-session-button'))
  return mounted
}

/** A remote window with a second agent on, the folder browser opened from "New Antigravity session in a folder…". */
async function openBrowserForAntigravity(): Promise<FakeApiary> {
  const { fake } = await openBrowser(true, withProviders({}, {}))
  await userEvent.click(page.getByRole('menuitem', { name: 'New Antigravity session in a folder…' }))
  await until(() => rows().length > 0)
  return fake
}

afterEach(() => { history.replaceState(null, '', location.pathname) })

describe('the folder browser in a remote window', () => {
  it('opens in place of the native picker', async () => {
    const { fake } = await openBrowser(true)
    await expect.element(page.getByTestId('folder-browser')).toBeVisible()
    expect(document.querySelector('#folder-browser-title')?.textContent).toBe('Choose a folder on work-box')
    expect(fake.callsTo('newSessionInPickedFolder')).toHaveLength(0)
    await until(() => rows().length > 0)
    expect(rows()).toEqual(['origin.git', 'picked', 'repo-c', 'repo-c-wt', 'work-a', 'work-b'])
  })

  it('a local window still uses the native picker', async () => {
    const { fake } = await openBrowser(false)
    await expect.poll(() => fake.callsTo('newSessionInPickedFolder').length).toBe(1)
    expect(document.querySelector('[data-testid="folder-browser"]')).toBeNull()
  })

  it('navigates with the mouse: double click enters, a crumb and Up go back', async () => {
    await openBrowser(true)
    await until(() => rows().length > 0)
    await userEvent.dblClick(row('work-a'))
    await until(() => rows().join() === 'src')
    expect(crumbs()).toContain('work-a')
    await expect.element(page.getByTestId('folder-start')).toHaveTextContent('Start session in work-a')
    await userEvent.click(page.getByTestId('folder-up'))
    await until(() => rows().length > 1)
    await expect.element(page.getByTestId('folder-up')).toBeDisabled()
    await userEvent.dblClick(row('work-a'))
    await until(() => rows().join() === 'src')
    await userEvent.click(page.getByTestId('folder-crumb').first())
    await until(() => rows().length > 1)
  })

  it('navigates with the keyboard: arrows select, Enter enters, Backspace goes up, Escape closes', async () => {
    const { fake } = await openBrowser(true)
    await until(() => rows().length > 0)
    await expect.element(page.getByTestId('folder-list')).toHaveFocus()
    for (let i = 0; i < 5; i++) await userEvent.keyboard('{ArrowDown}')
    await expect.poll(() => document.querySelector('[data-testid="folder-row"].selected')?.textContent.trim()).toBe('work-a')
    await userEvent.keyboard('{Enter}')
    await until(() => rows().join() === 'src')
    await userEvent.keyboard('{Backspace}')
    await until(() => rows().length > 1)
    await userEvent.keyboard('{Escape}')
    await until(() => document.querySelector('[data-testid="folder-browser"]') === null)
    expect(fake.callsTo('folderBrowseClose')).toHaveLength(1)
    expect(fake.callsTo('newSessionInBrowsedFolder')).toHaveLength(0)
  })

  it('starts the session in the folder being shown, not the selected child', async () => {
    const { fake } = await openBrowser(true)
    await until(() => rows().length > 0)
    await userEvent.dblClick(row('work-a'))
    await until(() => rows().join() === 'src')
    await userEvent.click(row('src'))
    await userEvent.click(page.getByTestId('folder-start'))
    await expect.poll(() => fake.callsTo('newSessionInBrowsedFolder').length).toBe(1)
    await expect.element(page.getByTestId('terminal-session')).toBeVisible()
    await until(() => document.querySelector('[data-testid="folder-browser"]') === null)
    // The folder is the one shown (the fake starts in `/fixture/<path>`), which the label names.
    await expect.element(page.getByTestId('terminal-session')).toBeVisible()
    expect(document.body.textContent).toContain('work-a')
  })

  it('starts the agent that was chosen', async () => {
    const fake = await openBrowserForAntigravity()
    await userEvent.click(page.getByTestId('folder-start'))
    await expect.poll(() => fake.callsTo('newSessionInBrowsedFolder').length).toBe(1)
    expect(fake.callsTo('newSessionInBrowsedFolder')[0]).toEqual(['browse-1', { provider: 'antigravity' }])
  })

  it('says why the chosen agent cannot start there, and starts no other', async () => {
    const fake = await openBrowserForAntigravity()
    const refusal = 'Antigravity is switched off in Settings → Antigravity'
    fake.override('newSessionInBrowsedFolder', async (_id, start) => {
      if (start?.provider === 'antigravity') throw new Error(refusal)
      return { ptyId: asPtyId('new:1'), cwd: '/fixture', label: 'fixture', provider: 'claude', sessionId: null }
    })
    await userEvent.click(page.getByTestId('folder-start'))
    await expect.element(page.getByTestId('folder-error')).toHaveTextContent(refusal)
    expect(fake.callsTo('newSessionInBrowsedFolder')).toHaveLength(1)
    expect(document.querySelector('[data-testid="terminal-session"]')).toBeNull()
  })

  it('a fault in a row shows a dialog fallback that closes, the window stays, and the request settles with null', async () => {
    expectConsoleError(/Cannot read properties of null/)
    const { fake } = await renderApp()
    fake.override('folderBrowseOpen', async () => ({ id: 'b-1', crumbs: ['~'], entries: [null as never], atRoot: true }))
    const results: Array<NewSessionInfo | null> = []
    function Probe(): JSX.Element {
      const { request, element } = useFolderBrowserRequest('work-box')
      return <><button data-testid="probe" onClick={() => { void request().then((r) => { results.push(r) }) }} />{element}</>
    }
    await mountUi(<NotificationProvider><Probe /></NotificationProvider>)
    await userEvent.click(page.getByTestId('probe'))
    await expect.element(page.getByTestId('dialog-crash')).toBeVisible()
    expect(document.querySelector('[data-testid="crash-pane"]')).toBeNull()
    expect(results).toEqual([])
    await userEvent.click(page.getByTestId('dialog-crash-close'))
    await until(() => document.querySelector('[data-testid="dialog-crash"]') === null)
    expect(results).toEqual([null])
  })

  it('shows a refusal inline and keeps the list', async () => {
    const { fake } = await openBrowser(true)
    await until(() => rows().length > 0)
    fake.override('folderBrowseEnter', async () => { throw new Error('That folder is not here.') })
    await userEvent.dblClick(row('work-a'))
    await expect.element(page.getByTestId('folder-error')).toHaveTextContent('That folder is not here.')
    expect(rows()).toHaveLength(6)
  })
})
