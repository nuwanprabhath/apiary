import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { renderApp } from './renderApp'
import { nextFrames, settled, stays, until } from './helpers'
import { message, mrDeskStatus, regentStatus, scoutStatus, withMrDesk, withRegent, withScout } from './residentFixtures'

const USAGE: StatusBarItem = {
  pluginId: 'claude-usage', id: 'usage', icon: 'gauge', text: '5h 12%', title: 'Claude usage',
  tone: 'normal', action: { kind: 'panel' }, detail: [],
}

const badge = (): HTMLElement | null => document.querySelector('[data-testid="resident-badge-regent"]')
const bar = (): HTMLElement | null => document.querySelector('[data-testid="status-bar"]')
const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')

describe('the resident badge', () => {
  it('renders left of the plugin items', async () => {
    await renderApp({ statusBar: [USAGE] }, (fake) => { withRegent(fake) })
    await until(() => badge() !== null)
    const usage = document.querySelector('[data-testid="status-item-claude-usage-usage"]')!
    const spacer = document.querySelector('[data-testid="status-bar-floor"]')!
    expect(badge()!.getBoundingClientRect().right).toBeLessThanOrEqual(usage.getBoundingClientRect().left)
    expect(badge()!.getBoundingClientRect().left).toBeGreaterThanOrEqual(spacer.getBoundingClientRect().right)
  })

  // Four waits of up to 8 s and two settles: more than the 15 s default for a browser test leaves
  // under load, which is how it failed in a full run while passing alone. The hovers are forced:
  // what is checked is the shade, and under load the badge's own motion kept Playwright waiting for
  // it to be still.
  it('shades on hover like the other status bar items, idle and working alike', { timeout: 60_000 }, async () => {
    const { fake } = await renderApp({ statusBar: [USAGE] }, (f) => { withRegent(f) })
    await until(() => badge()?.dataset.state === 'idle')
    const bg = (): string => getComputedStyle(badge()!).backgroundColor
    // The badge fades between states, and hover waits for the element to stop moving: read the
    // resting colour and position only once both have settled, however slow the frames are.
    const box = (): string => JSON.stringify(badge()!.getBoundingClientRect())
    await settled(() => bg() + box(), 5, 8000)
    const idle = bg()
    await userEvent.hover(badge()!, { force: true })
    await until(() => bg() !== idle, 8000)
    const usage = document.querySelector<HTMLElement>('[data-testid="status-item-claude-usage-usage"]')!
    await userEvent.hover(usage, { force: true })
    await until(() => bg() === idle, 8000)
    // Its shade fades in too: waited for, as the badge's is.
    await expect.poll(() => getComputedStyle(usage).backgroundColor, { timeout: 8000 }).not.toBe(idle)

    fake.emit('residentsChanged', [regentStatus('working', 'Searching sessions')])
    await until(() => badge()?.dataset.state === 'working')
    await settled(() => bg() + box(), 5, 8000)
    const working = bg()
    await userEvent.hover(badge()!, { force: true })
    await until(() => bg() !== working, 8000)
  })

  it('the bar shows when a resident is configured with no plugin items', async () => {
    await renderApp({}, (fake) => { withRegent(fake, { enabled: false }) })
    await until(() => badge() !== null)
    expect(bar()).not.toBeNull()
    expect(badge()!.dataset.state).toBe('asleep')
  })

  it('asleep, idle and working set data-state', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge()?.dataset.state === 'idle')
    fake.emit('residentsChanged', [regentStatus('working', 'Searching sessions')])
    await until(() => badge()?.dataset.state === 'working')
    expect(badge()!.getAttribute('aria-label')).toBe('Regent: working, Searching sessions')
    fake.emit('residentsChanged', [regentStatus('asleep')])
    await until(() => badge()?.dataset.state === 'asleep')
    expect(badge()!.getAttribute('aria-label')).toBe('Regent: asleep')
  })

  it('working shows the activity text in a bar that already has room for it', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge()?.dataset.state === 'idle')
    const idleHeight = bar()!.getBoundingClientRect().height
    fake.emit('residentsChanged', [regentStatus('working', 'Reading API auth')])
    await expect.element(page.getByTestId('resident-badge-regent')).toHaveTextContent('Reading API auth')
    expect(bar()!.getBoundingClientRect().height).toBe(idleHeight)
    expect(badge()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar()!.getBoundingClientRect().bottom)
  })

  it('click toggles the popup', async () => {
    await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge() !== null)
    await userEvent.click(badge()!)
    await until(() => popup() !== null)
    expect(badge()!.getAttribute('aria-expanded')).toBe('true')
    await userEvent.click(badge()!)
    await until(() => popup() === null)
    expect(badge()!.getAttribute('aria-expanded')).toBe('false')
  })

  it('the unread dot appears for a message while closed and clears on open', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge() !== null)
    const dot = (): Element | null => badge()!.querySelector('.resident-unread')
    expect(dot()).toBeNull()
    fake.emit('residentMessage', { residentId: 'regent', message: message('assistant', 'Digest finished.') })
    await until(() => dot() !== null)
    await userEvent.click(badge()!)
    await until(() => popup() !== null && dot() === null)
  })
})

const mrBadge = (): HTMLElement | null => document.querySelector('[data-testid="resident-badge-mr-desk"]')
const menu = (): HTMLElement | null => document.querySelector('[data-testid="resident-menu"]')
const menuLabels = (): string[] => [...menu()!.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim())

function rightClick(el: HTMLElement): void {
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }))
}

async function clickMenuItem(label: string): Promise<void> {
  const item = [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent.trim() === label)!
  await userEvent.click(item)
}

const DESK_DESCRIPTION = 'Shows every MR the desk watches, grouped by what each waits on.'
const DESK_ACTIONS = { quickActions: [{ id: 'desk', label: 'Show the desk', description: DESK_DESCRIPTION, opensPopup: true, confirm: null }, { id: 'stats', label: 'Show stats', description: '', opensPopup: true, confirm: null }] }
/** A theme token as the browser computes it for a background. */
const colourOf = (token: string): string => {
  const probe = document.createElement('i')
  probe.style.backgroundColor = `var(${token})`
  document.body.append(probe)
  const colour = getComputedStyle(probe).backgroundColor
  probe.remove()
  return colour
}
const tint = (el: Element): string => getComputedStyle(el).getPropertyValue('--resident-tint').trim()

describe('the badge draws its kind and says when it needs you', () => {
  it('the honey-pot appearance draws the pot in the amber palette', async () => {
    await renderApp({}, (f) => { withRegent(f); withMrDesk(f) })
    await until(() => mrBadge() !== null && badge() !== null)
    const orb = mrBadge()!.querySelector<HTMLElement>('.resident-orb')!
    expect(orb.dataset.palette).toBe('amber')
    expect(orb.dataset.animation).toBe('stir')
    expect(orb.querySelector('.pot-dipper')).not.toBeNull()
    expect(orb.querySelector('.bee-wing-l')).toBeNull()
    expect(badge()!.querySelector('.bee-wing-l')).not.toBeNull()
    expect(tint(orb)).not.toBe(tint(badge()!.querySelector('.resident-orb')!))
  })

  it('attention shows an amber count on the face and the summary beside it', async () => {
    await renderApp({}, (f) => { withRegent(f); f.state.residentAttention.set('regent', { count: 3, summary: '3 MRs wait for your review' }) })
    await until(() => badge()?.dataset.needs === 'true')
    expect(badge()!.querySelector('[data-testid="resident-count"]')!.textContent).toBe('3')
    expect(badge()!.querySelector('.resident-activity')!.textContent).toBe('3 MRs wait for your review')
    expect(getComputedStyle(badge()!.querySelector('.resident-activity')!).display).not.toBe('none')
    expect(getComputedStyle(badge()!.querySelector('[data-testid="resident-count"]')!).backgroundColor).toBe(colourOf('--warning'))
  })

  it('unpublished drafts keep a muted count, say so beside the face, and stay after the popup opens', async () => {
    const drafts = { count: 2, summary: '2 unpublished drafts', items: ['!1735', '!1730'] }
    const { fake } = await renderApp({}, (f) => { withMrDesk(f); f.state.residentPending.set('mr-desk', drafts) })
    const desk = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="resident-badge-mr-desk"]')
    await until(() => desk()?.dataset.pending === 'true')
    const count = desk()!.querySelector<HTMLElement>('[data-testid="resident-pending"]')!
    expect(count.textContent).toBe('2')
    expect(getComputedStyle(count).backgroundColor).toBe(colourOf('--muted'))
    expect(desk()!.querySelector('.resident-activity')!.textContent).toBe('2 unpublished drafts')
    expect(getComputedStyle(desk()!.querySelector('.resident-activity')!).display).not.toBe('none')
    expect(desk()!.dataset.needs).toBeUndefined()
    expect(desk()!.getAttribute('aria-label')).toContain('2 unpublished drafts')
    // Unlike attention, seeing the popup does not clear them: only publishing does.
    await userEvent.click(desk()!)
    await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
    await stays(() => desk()?.dataset.pending === 'true', 200, 'the drafts stay until published')
    expect(fake.callsTo('residentSeen')).toEqual([])
  })

  it('a count of 0 shows "!", and the count replaces the unread dot', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f); f.state.residentAttention.set('regent', { count: 0, summary: 'A question for you' }) })
    await until(() => badge()?.dataset.needs === 'true')
    fake.emit('residentMessage', { residentId: 'regent', message: message('assistant', 'Hello') })
    await stays(() => badge()!.querySelector('.resident-unread') === null, 200, 'no unread dot while the count shows')
    expect(badge()!.querySelector('[data-testid="resident-count"]')!.textContent).toBe('!')
  })

  it('permission requests count, say "Waiting for your OK", and working keeps the activity', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge()?.dataset.state === 'idle')
    const permissions = [{ requestId: 'a', tool: 'Bash', summary: 'Run: glab mr list' }, { requestId: 'b', tool: 'Edit', summary: 'Edit notes.md' }]
    fake.emit('residentsChanged', [{ ...regentStatus('idle'), permissions }])
    await until(() => badge()?.querySelector('[data-testid="resident-count"]')?.textContent === '2')
    expect(badge()!.textContent).toContain('Waiting for your OK')
    fake.emit('residentsChanged', [{ ...regentStatus('working', 'Reading API auth'), permissions }])
    await until(() => badge()!.textContent.includes('Reading API auth'))
    expect(badge()!.dataset.needs).toBe('true')
  })

  it('opening the popup marks the resident seen and clears the attention', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f); f.state.residentAttention.set('regent', { count: 2, summary: '2 MRs' }) })
    await until(() => badge()?.dataset.needs === 'true')
    await userEvent.click(badge()!)
    await until(() => fake.callsTo('residentSeen').length === 1)
    await until(() => badge()!.dataset.needs === undefined)
    expect(fake.callsTo('residentSeen')[0]).toEqual(['regent'])
  })
})

describe("the badge's right-click menu", () => {
  it('lists Open chat, the kind actions, Turn off and Settings…', async () => {
    const { fake } = await renderApp({}, (f) => { withMrDesk(f) })
    await until(() => mrBadge() !== null)
    fake.emit('residentsChanged', [mrDeskStatus('idle', DESK_ACTIONS)])
    await until(() => mrBadge()!.dataset.state === 'idle')
    rightClick(mrBadge()!)
    await until(() => menu() !== null)
    expect(menuLabels()).toEqual(['Open chat', 'Show the desk', 'Show stats', 'Turn off', 'Settings…'])
  })

  it('opens from the keyboard with Shift+F10 and the context-menu key', async () => {
    await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge() !== null)
    badge()!.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await until(() => menu() !== null)
    await userEvent.keyboard('{Escape}')
    await until(() => menu() === null)
    badge()!.focus()
    await userEvent.keyboard('{ContextMenu}')
    await until(() => menu() !== null)
    expect(menuLabels()).toContain('Settings…')
  })

  it('Open chat opens the popup', async () => {
    await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge() !== null)
    rightClick(badge()!)
    await until(() => menu() !== null)
    await clickMenuItem('Open chat')
    await until(() => popup() !== null)
    expect(menu()).toBeNull()
  })

  it('an item with a description shows an info icon and its card on hover and on keyboard focus; one without has no icon', async () => {
    const { fake } = await renderApp({}, (f) => { withMrDesk(f) })
    await until(() => mrBadge() !== null)
    fake.emit('residentsChanged', [mrDeskStatus('idle', DESK_ACTIONS)])
    await until(() => mrBadge()!.dataset.state === 'idle')
    rightClick(mrBadge()!)
    await until(() => menu() !== null)
    const item = (label: string): HTMLElement => [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent.trim() === label)!
    const card = (): HTMLElement | null => document.querySelector('[data-testid="menu-info-card"]')
    expect(item('Show the desk').querySelector('.info-icon')).not.toBeNull()
    expect(item('Show the desk').getAttribute('aria-description')).toBe(DESK_DESCRIPTION)
    expect(item('Show stats').querySelector('.info-icon')).toBeNull()
    expect(item('Open chat').getAttribute('aria-description')).toBe("Opens this resident's chat.")
    await userEvent.hover(item('Show the desk'))
    await until(() => card()?.textContent === DESK_DESCRIPTION)
    await userEvent.hover(item('Show stats'))
    await until(() => card() === null)
    item('Show the desk').focus()
    await until(() => card()?.textContent === DESK_DESCRIPTION)
  })

  it('a quick action runs and opens the popup', async () => {
    const { fake } = await renderApp({}, (f) => { withMrDesk(f) })
    fake.override('residentQuickAction', async () => {})
    await until(() => mrBadge() !== null)
    fake.emit('residentsChanged', [mrDeskStatus('idle', DESK_ACTIONS)])
    await until(() => mrBadge()!.dataset.state === 'idle')
    rightClick(mrBadge()!)
    await until(() => menu() !== null)
    await clickMenuItem('Show stats')
    await until(() => fake.callsTo('residentQuickAction').length === 1)
    expect(fake.callsTo('residentQuickAction')[0]).toEqual(['mr-desk', 'stats'])
    await until(() => popup() !== null)
  })

  it('a quick action that does not open the popup runs, leaves the popup shut and shows the badge working', async () => {
    const { fake } = await renderApp({}, (f) => { withMrDesk(f) })
    const actions = [{ id: 'check-now', label: 'Check my MRs now', description: '', opensPopup: false, confirm: null }, ...DESK_ACTIONS.quickActions]
    fake.override('residentQuickAction', async () => {
      fake.emit('residentsChanged', [mrDeskStatus('working', { quickActions: actions, activity: 'Checking my MRs' })])
    })
    await until(() => mrBadge() !== null)
    fake.emit('residentsChanged', [mrDeskStatus('idle', { quickActions: actions })])
    await until(() => mrBadge()!.dataset.state === 'idle')
    rightClick(mrBadge()!)
    await until(() => menu() !== null)
    await clickMenuItem('Check my MRs now')
    await until(() => fake.callsTo('residentQuickAction').length === 1)
    expect(fake.callsTo('residentQuickAction')[0]).toEqual(['mr-desk', 'check-now'])
    await until(() => mrBadge()!.dataset.state === 'working')
    expect(mrBadge()!.textContent).toContain('Checking my MRs')
    await stays(() => popup() === null, 300, 'the popup stays shut')
  })

  it('Turn off switches the resident off', async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f) })
    await until(() => badge() !== null)
    rightClick(badge()!)
    await until(() => menu() !== null)
    await clickMenuItem('Turn off')
    await until(() => fake.state.settings.residents[0]?.enabled === false)
    await until(() => badge()!.dataset.state === 'asleep')
    rightClick(badge()!)
    await until(() => menu() !== null)
    expect(menuLabels()).toContain('Turn on')
  })

  it("Settings… opens Settings at the resident's card and highlights it", async () => {
    await renderApp({}, (f) => { withRegent(f); withMrDesk(f) })
    await until(() => mrBadge() !== null)
    rightClick(mrBadge()!)
    await until(() => menu() !== null)
    await clickMenuItem('Settings…')
    await until(() => document.querySelector('[data-testid="resident-card-mr-desk"]') !== null)
    const card = document.querySelector<HTMLElement>('[data-testid="resident-card-mr-desk"]')!
    await until(() => card.dataset.revealed === 'true')
    await until(() => {
      const r = card.getBoundingClientRect()
      return r.top >= 0 && r.top < window.innerHeight
    })
    await until(() => card.dataset.revealed === 'false', 4000)
    expect(document.querySelector('[data-testid="residents-section"]')).not.toBeNull()
  })
})

/** Whether the point lies inside what `el` clips to: its rounded box grown by its clip margin (true when it does not clip). */
function insideClip(el: HTMLElement, x: number, y: number): boolean {
  const s = getComputedStyle(el)
  if (s.overflowX === 'visible' && s.overflowY === 'visible') return true
  const b = el.getBoundingClientRect()
  // The clip reaches past the border box by its margin, its corners growing with it.
  const m = parseFloat(s.overflowClipMargin) || 0
  const r = { left: b.left - m, right: b.right + m, top: b.top - m, bottom: b.bottom + m }
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false
  const radius = Math.min(parseFloat(s.borderTopLeftRadius), b.width / 2, b.height / 2) + m
  const cx = Math.min(Math.max(x, r.left + radius), r.right - radius)
  const cy = Math.min(Math.max(y, r.top + radius), r.bottom - radius)
  return Math.hypot(x - cx, y - cy) <= radius + 0.5
}

describe('the badge is quiet', () => {
  it.each([22, 34, 52])('no fill, border, ring or glow in any state, in a %i px bar', async (px) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    const { fake } = await renderApp({}, (f) => { withMrDesk(f) })
    await until(() => mrBadge() !== null)
    const drafts = { count: 2, summary: '2 unpublished drafts', items: ['!1735'] }
    for (const status of [mrDeskStatus('asleep'), mrDeskStatus('idle'), mrDeskStatus('working'), mrDeskStatus('idle', { attention: { count: 2, summary: '2 MRs ready' } }), mrDeskStatus('idle', { pending: drafts })]) {
      fake.emit('residentsChanged', [status])
      await until(() => mrBadge()!.dataset.state === status.state && (mrBadge()!.dataset.needs === 'true') === (status.attention !== null) && (mrBadge()!.dataset.pending === 'true') === (status.pending !== null))
      await expect.poll(() => getComputedStyle(mrBadge()!).backgroundColor).toBe('rgba(0, 0, 0, 0)')
      expect(getComputedStyle(mrBadge()!).borderTopColor).toBe('rgba(0, 0, 0, 0)')
      for (const el of mrBadge()!.querySelectorAll('.resident-badge-orb, .resident-orb')) {
        expect(getComputedStyle(el).boxShadow).toBe('none')
        for (const part of ['::before', '::after']) expect(getComputedStyle(el, part).content).toBe('none')
      }
    }
  })
})

describe('the counts on the badge', () => {
  // On the work machine the drafts count at the orb's foot was cut by the pill's rounded edge.
  it.each([22, 34, 52])('are drawn whole, not cut by the pill, in a %i px bar', async (px) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    const { fake } = await renderApp({}, (f) => { withMrDesk(f) })
    await until(() => mrBadge() !== null)
    fake.emit('residentsChanged', [mrDeskStatus('idle', {
      attention: { count: 2, summary: '2 MRs ready' }, pending: { count: 2, summary: '2 unpublished drafts', items: ['!1735'] },
    })])
    await until(() => mrBadge()?.querySelector('[data-testid="resident-pending"]') !== null)
    for (const id of ['resident-pending', 'resident-count']) {
      const count = mrBadge()!.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
      count.style.animation = 'none'
      await nextFrames(2)
      const b = count.getBoundingClientRect()
      // What is painted: the count's own rounded shape (its box corners are not), with its 1px ring.
      const k = Math.min(parseFloat(getComputedStyle(count).borderTopLeftRadius), b.height / 2) * (1 - Math.SQRT1_2) - 1
      const c = { left: b.left + k, right: b.right - k, top: b.top + k, bottom: b.bottom - k }
      for (const [x, y] of [[c.left, c.top], [c.right, c.top], [c.left, c.bottom], [c.right, c.bottom]] as const) {
        expect(insideClip(mrBadge()!, x, y), `${id} corner ${String(x)},${String(y)}`).toBe(true)
      }
    }
  })
})

/** Whether a point lies inside the pill's own rounded border box: what the person sees as the pill, without the clip's margin. */
function insidePill(el: HTMLElement, x: number, y: number): boolean {
  const b = el.getBoundingClientRect()
  if (x < b.left || x > b.right || y < b.top || y > b.bottom) return false
  const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius), b.width / 2, b.height / 2)
  const cx = Math.min(Math.max(x, b.left + radius), b.right - radius)
  const cy = Math.min(Math.max(y, b.top + radius), b.bottom - radius)
  return Math.hypot(x - cx, y - cy) <= radius
}

describe('the progress line on the badge', () => {
  // On the work machine the line's ends stuck out past the pill's rounded ends in the tall bar.
  it.each([22, 34, 52])('lies inside the pill, under its words, in a %i px bar', async (px) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    const scout = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="resident-badge-scout"]')
    await until(() => scout() !== null)
    fake.emit('residentsChanged', [scoutStatus('working', {
      activity: 'Running tka sync sweep', progress: { label: 'Reading tickets', done: 71, total: 346, etaMs: 300_000 },
    })])
    await until(() => scout()?.querySelector('[data-testid="resident-progress-bar"]') !== null)
    // The pill's whole box and the line's, not only the width: the status bar's height eases in
    // when a resident first appears, and on a slow machine (the nightly's CPU limit) the corners
    // were read mid-way, with the pill still short.
    const line = (): HTMLElement => scout()!.querySelector<HTMLElement>('[data-testid="resident-progress-bar"]')!
    await settled(() => JSON.stringify([scout()!.getBoundingClientRect(), line().getBoundingClientRect()]), 6)
    const bar = line().getBoundingClientRect()
    for (const [x, y] of [[bar.left, bar.top], [bar.right, bar.top], [bar.left, bar.bottom], [bar.right, bar.bottom]] as const) {
      expect(insidePill(scout()!, x, y), `corner ${String(x)},${String(y)}`).toBe(true)
    }
    const words = scout()!.querySelector('.resident-activity')!.getBoundingClientRect()
    expect(bar.left).toBeGreaterThanOrEqual(Math.floor(words.left))
  })
})
