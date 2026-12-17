import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { message, regentStatus, withMrDesk, withRegent } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'

const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')
const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="resident-reply-button"]')]
const tick = (s: string): string => '`' + s + '`'
const DESK = 'I reviewed !1922 and it looks good. To approve it, reply ' + tick('approve !1922') + '.'

async function openPopup(history: ReturnType<typeof message>[]): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => { withRegent(f, { history }) })
  await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
  await until(() => popup() !== null)
  return fake
}

describe('reply buttons in the resident chat', () => {
  it('shows a button for the reply asked for and sends it once', async () => {
    const fake = await openPopup([message('user', 'Review !1922'), message('assistant', DESK)])
    await until(() => buttons().length === 1)
    expect(buttons()[0]!.textContent).toBe('approve !1922')
    expect(buttons()[0]!.getAttribute('aria-label')).toBe('Reply approve !1922')
    expect(popup()!.querySelector('.resident-msg-assistant')!.textContent).toContain('reply approve !1922')
    await userEvent.dblClick(buttons()[0]!)
    // The answer to the reply is the newest assistant message now, and it asks for nothing.
    await until(() => popup()!.textContent.includes('You said: approve !1922'))
    expect(fake.callsTo('residentSend')).toEqual([['regent', 'approve !1922']])
    expect(buttons()).toHaveLength(0)
  })

  it('shows no button on a person\'s message', async () => {
    await openPopup([message('user', DESK), message('assistant', 'Fine.')])
    await until(() => popup()!.textContent.includes('Fine.'))
    expect(buttons()).toHaveLength(0)
  })

  it('shows buttons only on the newest assistant message, so an old ask is not clickable again', async () => {
    const OLD = 'Earlier: to approve it, reply ' + tick('approve !1800') + '.'
    await openPopup([message('assistant', OLD), message('user', 'And !1922?'), message('assistant', DESK), message('user', 'thanks')])
    await until(() => popup()!.textContent.includes('thanks'))
    await until(() => buttons().length === 1)
    expect(buttons().map((b) => b.textContent)).toEqual(['approve !1922'])
  })

  it('gives the MR desk an Approve and a Publish notes button for an "okay to approve" line, and Regent none', async () => {
    const text = 'Still waiting on you: 1. [!1968](https://gitlab.example/x/-/merge_requests/1968) okay to approve since 17:26. Review notes 1.1 and 1.2 aren\'t posted.'
    const { fake } = await renderApp({}, (f) => { withMrDesk(f); f.state.residentHistory.set('mr-desk', [message('assistant', text)]) })
    await until(() => document.querySelector('[data-testid="resident-badge-mr-desk"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-mr-desk"]')!)
    await until(() => buttons().length === 2)
    expect(buttons().map((b) => b.textContent)).toEqual(['Approve !1968', 'Publish notes !1968'])
    await userEvent.click(buttons()[0]!)
    await until(() => fake.callsTo('residentSend').length === 1)
    expect(fake.callsTo('residentSend')).toEqual([['mr-desk', 'approve !1968']])
  })

  it('shows Regent no Approve button for the same words', async () => {
    await openPopup([message('assistant', 'Still waiting on you: 1. [!1968](u) okay to approve since 17:26.')])
    await until(() => popup()!.textContent.includes('okay to approve'))
    expect(buttons()).toHaveLength(0)
  })

  it('disables the buttons while the resident works', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f, { history: [message('assistant', DESK)] }) })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    fake.emit('residentsChanged', [regentStatus('working', 'Reviewing')])
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => buttons().length === 1)
    expect(buttons()[0]!.disabled).toBe(true)
  })
})
