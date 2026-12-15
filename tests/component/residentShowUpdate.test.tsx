import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ResidentMessage } from '@shared/domain/residents'
import { renderApp } from './renderApp'
import { stays, until } from './helpers'
import { message, scoutStatus, withRegent, withScout } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'
import { must } from './must'

const badge = (id = 'regent'): HTMLElement | null => document.querySelector(`[data-testid="resident-badge-${id}"]`)
const menu = (): HTMLElement | null => document.querySelector('[data-testid="resident-menu"]')
const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')
const showItem = (): HTMLElement | null => document.querySelector('[data-testid="context-menu-show-update"]')
const highlighted = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"] .resident-msg[data-highlighted="true"]')

function rightClick(el: HTMLElement): void {
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }))
}

const LONG = 'Lorem ipsum dolor sit amet. '.repeat(40)

/** A long chat with an own-turn answer early on, so the popup's usual place (the end) does not show it. */
function history(): ResidentMessage[] {
  const before = [message('user', 'Watch the build'), message('assistant', `Watching.\n\n${LONG}`)]
  const update: ResidentMessage = { id: 'update-1', role: 'assistant', text: '**The build finished**: 3 tests failed in `auth`, all from the token refresh change.\nDetails follow.', at: Date.now(), streaming: false }
  const after = [message('user', 'And the docs?'), message('assistant', `The docs are fine.\n\n${LONG}`), message('user', 'Thanks'), message('assistant', `Anytime.\n\n${LONG}`)]
  return [...before, update, ...after]
}

async function withUpdate(messageId: string | undefined): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => {
    withRegent(f, { history: history() })
    f.state.residentAttention.set('regent', { count: 1, summary: 'New update', ...(messageId === undefined ? {} : { messageId }) })
  })
  await until(() => badge()?.dataset.needs === 'true')
  return fake
}

function inView(el: HTMLElement): boolean {
  const body = must(document.querySelector<HTMLElement>('[data-testid="resident-conversation"]')).getBoundingClientRect()
  const r = el.getBoundingClientRect()
  return r.top >= body.top - 1 && r.top < body.bottom
}

describe('"Show the update" in a resident\'s menu', () => {
  it('is the first item only while there is an update, with the update\'s first line under it', async () => {
    await withUpdate('update-1')
    rightClick(badge()!)
    await until(() => menu() !== null)
    const first = must(menu()!.querySelector<HTMLElement>('[role="menuitem"]'))
    expect(first.dataset.testid).toBe('context-menu-show-update')
    expect(must(first.querySelector('.context-menu-label')).textContent).toBe('Show the update')
    expect(must(first.querySelector('.context-menu-detail')).textContent).toBe('The build finished: 3 tests failed in auth, all from the token refresh change.')
  })

  it('opens the chat scrolled to the update, highlights it, and clears the attention', async () => {
    const fake = await withUpdate('update-1')
    rightClick(badge()!)
    await until(() => showItem() !== null)
    await userEvent.click(showItem()!)
    await until(() => popup() !== null && highlighted() !== null)
    const shown = highlighted()!
    expect(shown.dataset.messageId).toBe('update-1')
    expect(inView(shown)).toBe(true)
    await until(() => fake.callsTo('residentSeen').length === 1)
    await until(() => badge()!.dataset.needs === undefined)
  })

  it('without a recorded message, shows the newest answer', async () => {
    await withUpdate(undefined)
    rightClick(badge()!)
    await until(() => showItem() !== null)
    expect(showItem()!.querySelector('.context-menu-detail')?.textContent).toBe('Anytime.')
    await userEvent.click(showItem()!)
    await until(() => highlighted() !== null)
    expect(highlighted()!.textContent).toContain('Anytime.')
  })

  it('a click on the badge\'s "New update" line does the same', async () => {
    await withUpdate('update-1')
    const line = must(badge()!.querySelector<HTMLElement>('.resident-activity'))
    expect(line.textContent).toBe('New update')
    await userEvent.click(line)
    await until(() => highlighted() !== null)
    expect(highlighted()!.dataset.messageId).toBe('update-1')
  })

  it('is not there without an update', async () => {
    await renderApp({}, (f) => { withRegent(f, { history: history() }) })
    await until(() => badge() !== null)
    rightClick(badge()!)
    await until(() => menu() !== null)
    await stays(() => showItem() === null, 200, 'no Show the update without one')
  })

  it('for Scout\'s comments for you, runs its "What\'s for me" and names the tickets', async () => {
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    fake.override('residentQuickAction', async () => {})
    await until(() => badge('scout') !== null)
    fake.emit('residentsChanged', [scoutStatus('idle', {
      pending: { count: 1, summary: '1 update for you', items: ['#3301'], showAction: 'for-you' },
      quickActions: [{ id: 'for-you', label: 'What\'s for me', description: '', opensPopup: true, confirm: null }],
    })])
    await until(() => badge('scout')?.dataset.pending === 'true')
    rightClick(badge('scout')!)
    await until(() => showItem() !== null)
    expect(showItem()!.querySelector('.context-menu-detail')?.textContent).toBe('#3301')
    await userEvent.click(showItem()!)
    await until(() => fake.callsTo('residentQuickAction').length === 1)
    expect(fake.callsTo('residentQuickAction')[0]).toEqual(['scout', 'for-you'])
    await until(() => popup() !== null)
  })
})
