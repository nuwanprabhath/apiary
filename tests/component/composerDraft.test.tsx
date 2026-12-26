import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession, stays, until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { must } from './must'

/** What you typed and did not send stays with its session: across tab switches, and in another window. */
const A = 'Fix CSV export bug'
const B = 'Add worktree switcher'
const input = (): HTMLTextAreaElement => page.getByTestId('composer-input').element() as HTMLTextAreaElement

describe('an unsent message', () => {
  it('is still there after switching to another tab and back, and each tab keeps its own', async () => {
    await renderApp()
    await userEvent.click(sidebarSession(A))
    await userEvent.fill(page.getByTestId('composer-input'), 'half a thought about the export')
    await userEvent.click(sidebarSession(B))
    await until(() => input().value === '')
    await userEvent.fill(page.getByTestId('composer-input'), 'something else')
    await userEvent.click(sidebarSession(A))
    await until(() => input().value === 'half a thought about the export')
    await userEvent.click(sidebarSession(B))
    await until(() => input().value === 'something else')
    expect(input().value).toBe('something else')
  })

  it('is there in another window that opens the same session (a tab dragged across)', async () => {
    await renderApp()
    await userEvent.click(sidebarSession(A))
    await userEvent.fill(page.getByTestId('composer-input'), 'carried across')
    // A second window: a fresh app over the same storage.
    await renderApp()
    await userEvent.click(sidebarSession(A))
    await until(() => input().value === 'carried across')
    expect(input().value).toBe('carried across')
  })

  it('is gone once sent', async () => {
    await renderApp()
    await userEvent.click(sidebarSession(A))
    await userEvent.fill(page.getByTestId('composer-input'), 'send me')
    await userEvent.keyboard('{Enter}')
    await until(() => input().value === '')
    await userEvent.click(sidebarSession(B))
    await userEvent.click(sidebarSession(A))
    await until(() => document.querySelector('[data-testid="composer-input"]') !== null)
    expect(input().value).toBe('')
  })
})

/** Holds the session's program from starting until told, so a message stays on its way. */
function holdResume(fake: FakeApiary): { finish: () => void; fail: () => void } {
  const gate: { open: () => void; refuse: (e: Error) => void } = { open: () => {}, refuse: () => {} }
  const held = new Promise<void>((resolve, reject) => { gate.open = resolve; gate.refuse = reject })
  fake.override('resume', async (...args) => { await held; fake.restore('resume'); await fake.resume(...args) })
  return { finish: () => { gate.open() }, fail: () => { gate.refuse(new Error('claude did not start')) } }
}
const send = (): HTMLButtonElement => page.getByTestId('composer-send').element() as HTMLButtonElement

describe('a message on its way while its terminal starts', () => {
  const sendThenLeaveAndReturn = async (): Promise<{ fake: FakeApiary; finish: () => void; fail: () => void }> => {
    const { fake } = await renderApp()
    const gate = holdResume(fake)
    await userEvent.click(sidebarSession(A))
    await userEvent.fill(page.getByTestId('composer-input'), 'only once')
    await userEvent.keyboard('{Enter}')
    await until(() => send().textContent === 'Sending…')
    await userEvent.click(sidebarSession(B))
    await until(() => input().value === '')
    expect(input().disabled).toBe(false)
    await userEvent.click(sidebarSession(A))
    await until(() => input().value === 'only once')
    return { fake, ...gate }
  }

  it('is still being sent after a tab switch, and leaves the box once it has gone', async () => {
    const { fake, finish } = await sendThenLeaveAndReturn()
    expect(input().disabled).toBe(true)
    expect(send().disabled).toBe(true)
    expect(send().textContent).toBe('Sending…')
    await userEvent.keyboard('{Enter}')
    finish()
    await until(() => fake.callsTo('sendPrompt').length === 1)
    await userEvent.click(page.getByTestId('view-transcript'))
    await until(() => !input().disabled)
    expect(input().value).toBe('')
    await stays(() => fake.callsTo('sendPrompt').length === 1, 300, 'one message sent')
  })

  it('comes back to be sent again when the program did not start', async () => {
    const { fake, fail } = await sendThenLeaveAndReturn()
    expect(input().disabled).toBe(true)
    fail()
    await until(() => !input().disabled)
    expect(input().value).toBe('only once')
    expect(fake.callsTo('sendPrompt')).toEqual([])
  })

  /** The tab dragged to another window while its message is on its way: a fresh app over the same storage. */
  const dragMidSend = async (): Promise<{ finish: () => void; fail: () => void }> => {
    const { fake } = await renderApp()
    const gate = holdResume(fake)
    await userEvent.click(sidebarSession(A))
    await userEvent.fill(page.getByTestId('composer-input'), 'only once')
    await userEvent.keyboard('{Enter}')
    await until(() => send().textContent === 'Sending…')
    const other = await renderApp()
    // The first window's terminal, which the second fake does not have.
    other.fake.override('sendPrompt', async () => {})
    await userEvent.click(sidebarSession(A))
    await until(() => input().value === 'only once')
    return gate
  }

  it('is still being sent in another window its tab is dragged to, and leaves the box there too', async () => {
    const { finish } = await dragMidSend()
    await until(() => input().disabled)
    expect(send().textContent).toBe('Sending…')
    finish()
    await until(() => !input().disabled)
    expect(input().value).toBe('')
  })

  it('can be sent from the other window when the first one failed, or closed', async () => {
    const { fail } = await dragMidSend()
    await until(() => input().disabled)
    fail()
    await until(() => !input().disabled)
    expect(input().value).toBe('only once')

    await dragMidSend()
    await until(() => input().disabled)
    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    await until(() => !input().disabled)
    expect(input().value).toBe('only once')
  })

  it('hears of it from the other window itself', async () => {
    await dragMidSend()
    await until(() => input().disabled)
    const other = document.body.appendChild(document.createElement('iframe'))
    const storage = must(other.contentWindow).localStorage
    storage.setItem('apiary.drafts', '[]')
    storage.removeItem('apiary.sending')
    await until(() => !input().disabled)
    expect(input().value).toBe('')
    other.remove()
  })
})
