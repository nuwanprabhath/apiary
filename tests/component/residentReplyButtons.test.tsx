import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { message, regentStatus, withMrDesk, withRegent } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'

const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')
const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="resident-reply-button"]')]
const chips = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="resident-reply-chip"]')]
const input = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>('.resident-popup-input')!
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
  it('shows a chip for the reply asked for; pressing it fills the box and Send sends it once', async () => {
    const fake = await openPopup([message('user', 'Review !1922'), message('assistant', DESK)])
    await until(() => chips().length === 1)
    expect(chips()[0]!.textContent).toBe('approve !1922')
    await userEvent.click(chips()[0]!)
    expect(input().value).toBe('approve !1922')
    expect(chips()[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(fake.callsTo('residentSend')).toEqual([])
    await userEvent.click(document.querySelector<HTMLButtonElement>('.resident-popup-composer .btn.primary')!)
    await until(() => popup()!.textContent.includes('You said: approve !1922'))
    expect(fake.callsTo('residentSend')).toEqual([['regent', 'approve !1922']])
    expect(chips()).toHaveLength(0)
  })

  it('puts two picked drafts on two lines, removes one on a second press, and un-presses an edited line', async () => {
    await openPopup([message('assistant', 'Say ' + tick('draft 1.1') + ' or ' + tick('draft 1.2') + ' if you want.')])
    await until(() => chips().length === 2)
    await userEvent.click(chips()[1]!)
    await userEvent.click(chips()[0]!)
    expect(input().value).toBe('draft 1.1\ndraft 1.2')
    await userEvent.click(chips()[0]!)
    expect(input().value).toBe('draft 1.2')
    await userEvent.click(chips()[0]!)
    await userEvent.fill(input(), 'draft 1.1 please\ndraft 1.2')
    await until(() => chips()[0]!.getAttribute('aria-pressed') === 'false')
    expect(chips()[1]!.getAttribute('aria-pressed')).toBe('true')
  })

  it('groups many replies, selects all of a group, filters, and clears', async () => {
    const items = [1, 2, 3, 4, 5].flatMap((m) => ['### !' + String(1900 + m), ...[1, 2, 3, 4, 5].map((n) => '- ' + tick('draft ' + String(m) + '.' + String(n)))])
    await openPopup([message('assistant', 'Say any of these:\n' + items.join('\n'))])
    await until(() => chips().length > 0)
    expect(document.querySelectorAll('[data-testid="reply-group"]')).toHaveLength(5)
    const groupHead = document.querySelector('[data-testid="reply-group"]')!
    await userEvent.click([...groupHead.querySelectorAll<HTMLButtonElement>('.reply-link')].find((b) => b.textContent === 'Select all')!)
    expect(input().value.split('\n')).toHaveLength(5)
    expect(document.querySelector('.reply-summary')!.textContent).toContain('5 selected')
    await userEvent.click(document.querySelector<HTMLButtonElement>('.reply-summary .reply-link')!)
    expect(input().value).toBe('')
    await userEvent.fill(document.querySelector('.reply-picker-filter')!, '3.4')
    await until(() => chips().length === 1)
    expect(chips()[0]!.textContent).toBe('draft 3.4')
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
    await until(() => chips().length === 1)
    expect(chips().map((b) => b.textContent)).toEqual(['approve !1922'])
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

  it('shows one Approve for an MR the desk both calls okay and asks you to reply to, never a chip beside the button', async () => {
    const text = '1. [!1981](u) okay to approve.\n\nReply ' + tick('approve !1981') + ' or ' + tick('draft 1.1') + '.'
    await renderApp({}, (f) => { withMrDesk(f); f.state.residentHistory.set('mr-desk', [message('assistant', text)]) })
    await until(() => document.querySelector('[data-testid="resident-badge-mr-desk"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-mr-desk"]')!)
    await until(() => buttons().length === 1 && chips().length > 0)
    expect(buttons().map((b) => b.textContent)).toEqual(['Approve !1981'])
    expect(chips().map((c) => c.textContent)).toEqual(['draft 1.1'])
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
    await until(() => chips().length === 1)
    expect(chips()[0]!.disabled).toBe(true)
  })
})
