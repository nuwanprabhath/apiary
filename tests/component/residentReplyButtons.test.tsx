import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { message, regentStatus, withRegent } from './residentFixtures'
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

  it('disables the buttons while the resident works', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f, { history: [message('assistant', DESK)] }) })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    fake.emit('residentsChanged', [regentStatus('working', 'Reviewing')])
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => buttons().length === 1)
    expect(buttons()[0]!.disabled).toBe(true)
  })
})
