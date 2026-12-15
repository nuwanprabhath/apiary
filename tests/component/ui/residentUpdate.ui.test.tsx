import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ResidentMessage } from '@shared/domain/residents'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { message, scoutStatus, withRegent, withScout } from '../residentFixtures'
import { showResidentMessage } from '../../../src/renderer/state/residentPopup'
import { reviewUi } from './review'

const badge = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="resident-badge-${id}"]`)
const menu = (): Element | null => document.querySelector('[data-testid="resident-menu"]')
const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')

function rightClick(el: HTMLElement): void {
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }))
}

/** Opens the badge's menu afresh at each width: a menu is placed where the badge is when it opens. */
function menuOf(id: string): { open: () => Promise<void>; close: () => Promise<void> } {
  return {
    open: async () => {
      rightClick(badge(id)!)
      await until(() => menu() !== null)
    },
    close: async () => {
      await userEvent.keyboard('{Escape}')
      await until(() => menu() === null)
    },
  }
}

const SCOUT_ACTIONS = [
  { id: 'for-you', label: 'What\'s for me', description: 'Lists new comments on your tickets that need your reply; empty means none do.', opensPopup: true, confirm: null },
  { id: 'picks', label: 'Top picks', description: 'Shows the ten tickets Scout ranks as best to pick up next, and why.', opensPopup: true, confirm: null },
  { id: 'seen-all', label: 'Mark updates read', description: "Clears Scout's highlighted comments, so the badge stops counting them.", opensPopup: false, confirm: null },
  { id: 'check-now', label: 'Scout now', description: 'Runs a full Scout cycle now: syncs tickets, judges new ones and sorts new comments.', opensPopup: false, confirm: null },
]

const UPDATE: ResidentMessage = {
  id: 'update-1', role: 'assistant', at: Date.now(), streaming: false,
  text: 'The nightly build on main finished: 3 tests failed in the auth package, all from the token refresh change in !1830.\n\nThe failing tests are in `auth/refresh.test.ts`.',
}

/** "Show the update": the menu item with the update's first line, and the chat opened at it, highlighted. */
describe('UI: a resident\'s update', () => {
  it('Scout\'s menu with comments for you', async () => {
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => badge('scout') !== null)
    fake.emit('residentsChanged', [scoutStatus('idle', {
      pending: { count: 1, summary: '1 update for you', items: ['#3301'], showAction: 'for-you' }, quickActions: SCOUT_ACTIONS,
    })])
    await until(() => badge('scout')?.dataset.pending === 'true')
    const hovering = {
      ...menuOf('scout'),
      open: async (): Promise<void> => {
        await menuOf('scout').open()
        await userEvent.hover(document.querySelector('[data-testid="context-menu-action-picks"]')!)
        await until(() => document.querySelector('[data-testid="menu-info-card"]') !== null)
      },
    }
    await reviewUi('resident menu with an info card open (Scout)', { widths: [620, 1000], ...hovering })
    await reviewUi('resident menu show the update (Scout)', { widths: [620, 1000], ...menuOf('scout') })
  })

  it('a menu whose update has a long first line', async () => {
    await renderApp({}, (f) => {
      withRegent(f, { history: [message('user', 'Watch the nightly build'), UPDATE] })
      f.state.residentAttention.set('regent', { count: 1, summary: 'New update', messageId: 'update-1' })
    })
    await until(() => badge('regent')?.dataset.needs === 'true')
    await reviewUi('resident menu show the update (long line)', { widths: [620, 1000], ...menuOf('regent') })
  })

  it('the chat opened at the update, highlighted', async () => {
    const long = 'The docs build is fine; nothing changed there since yesterday. '.repeat(12)
    await renderApp({}, (f) => {
      withRegent(f, { history: [message('user', 'Watch the nightly build'), UPDATE, message('user', 'And the docs?'), message('assistant', long), message('user', 'Thanks'), message('assistant', long)] })
      f.state.residentAttention.set('regent', { count: 1, summary: 'New update', messageId: 'update-1' })
    })
    await until(() => badge('regent')?.dataset.needs === 'true')
    rightClick(badge('regent')!)
    await until(() => document.querySelector('[data-testid="context-menu-show-update"]') !== null)
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="context-menu-show-update"]')!)
    await until(() => popup()?.querySelector('[data-highlighted="true"]') !== null)
    document.documentElement.dataset.motion = 'reduced'
    try {
      // The highlight lasts a moment: each width and theme asks for the update again.
      await reviewUi('resident popup at the update', {
        widths: [620, 1000], within: popup,
        open: async () => {
          showResidentMessage('regent', 'update-1')
          await until(() => popup()?.querySelector('[data-highlighted="true"]') !== null)
        },
      })
    } finally {
      delete document.documentElement.dataset.motion
    }
  })
})
