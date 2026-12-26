/**
 * UI-1 step 1 and UI-4: App used to rebuild every object, array and handler it hands to Sidebar and
 * SessionColumn from scratch on every render — inline arrow functions, a fresh `new Set(...)` and
 * `new Map(...)` every time. That instability is what made `React.memo` on those components (and on
 * `SessionRow`) a no-op, so nothing downstream could be verified as actually working.
 *
 * This test proves the fix at the only place that matters: whether the memoised components skip a
 * render that has nothing to do with them. `vi.mock`-based prop capture does not work reliably in
 * this project's real-Chromium Vitest browser mode, so it reads what React itself already holds:
 * React 18 attaches a `__reactFiber$...`-keyed property to every rendered DOM node, and walking
 * `fiber.return` from a `data-testid` node finds the component's fiber and its `memoizedProps`.
 * A component that bailed out of a render keeps the *same* `memoizedProps` object; one that
 * re-rendered gets a new one. That is exactly the comparison `React.memo` makes, with nothing
 * mocked and no source touched to make it observable.
 *
 * The inner function of each memo is what the fiber's `type` names, hence `SidebarShell`,
 * `SessionColumnView` and `SessionRowView`.
 */
import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { REGENT_KIND } from '@shared/domain/residents'
import { renderApp } from './renderApp'
import { clickRowAction, nextFrames, sidebarSession, until } from './helpers'
import { trackRenders } from './renderTracker'
import type { FakeApiary } from './fakeApiary'
import { must } from './must'

interface Fiber {
  type: unknown
  return: Fiber | null
  memoizedProps: Record<string, unknown>
}

function fiberOf(el: Element): Fiber {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
  if (key === undefined) throw new Error('No React fiber on this element — is it actually mounted?')
  return must((el as unknown as Record<string, Fiber>)[key])
}

/** Walks up from a DOM node's fiber to the nearest ancestor whose component function is named
 *  `name` and returns the exact props object React holds for it. */
function propsOfAncestor(el: Element, name: string): Record<string, unknown> {
  let f: Fiber | null = fiberOf(el)
  while (f !== null) {
    if (typeof f.type === 'function' && (f.type as { name: string }).name === name) return f.memoizedProps
    f = f.return
  }
  throw new Error(`No "${name}" ancestor fiber found above this element`)
}

/** `read()` once it has returned the same objects for five frames in a row. */
async function steadyProps<T extends Record<string, unknown>>(read: () => T): Promise<T> {
  let last = read()
  for (let same = 0; same < 5;) {
    await nextFrames(1)
    const now = read()
    same = Object.keys(now).every((k) => now[k] === last[k]) ? same + 1 : 0
    last = now
  }
  return last
}

describe('App prop stability and memoisation (UI-1 step 1, UI-4)', () => {
  it('skips Sidebar and SessionColumn on a render of App that has nothing to do with either', async () => {
    const { fake } = await renderApp()
    await until(() => document.querySelector('[data-testid="session-column"]') !== null)

    const sidebarEl = page.getByTestId('sidebar').element()
    const columnEl = document.querySelector('[data-testid="session-column"]')!
    // Taken once the startup loads have landed: on a busy machine one still arriving after this
    // point re-rendered App with new props for a reason that has nothing to do with the change below.
    const before = await steadyProps(() => ({
      sidebar: propsOfAncestor(sidebarEl, 'SidebarShell'),
      column: propsOfAncestor(columnEl, 'SessionColumnView'),
    }))

    // An unrelated update: a theme option change, read by ThemeEffects alone — nothing Sidebar or
    // SessionColumn receive — driven through the real bridge call the Settings dialog itself uses.
    await window.apiary.themeSetOptions({ animated: false })
    await until(() => fake.state.theme.options.animated === false)
    // Frames for React to have committed the resulting App re-render.
    await nextFrames(2)

    // Same props objects: App rendered, handed both the same references, and `memo` bailed out.
    expect(propsOfAncestor(sidebarEl, 'SidebarShell')).toBe(before.sidebar)
    expect(propsOfAncestor(columnEl, 'SessionColumnView')).toBe(before.column)
  })

  it('re-renders a session row only when something it shows changed, not when the sidebar does', async () => {
    const { fake } = await renderApp()
    await until(() => page.getByTestId('session-item').elements().length > 0)

    const rowEl = page.getByTestId('session-item').first().element()
    const sidebarEl = page.getByTestId('sidebar').element()
    const before = {
      sidebar: propsOfAncestor(sidebarEl, 'SidebarShell'),
      row: propsOfAncestor(rowEl, 'SessionRowView'),
    }

    // The ~500 ms activity broadcast: it changes Sidebar's own `activeTabs` prop (so the Sidebar
    // genuinely re-renders) while leaving every row's props alone.
    fake.state.tabs = [{ windowNumber: 1, key: 'some-session', view: 'transcript', status: 'running', provider: 'claude', label: null }]
    fake.emit('activeTabsChanged')
    await until(() => propsOfAncestor(sidebarEl, 'SidebarShell') !== before.sidebar)
    await nextFrames(1)

    expect(propsOfAncestor(rowEl, 'SessionRowView')).toBe(before.row)
  })
})

/**
 * §7.2: the workspace used to be one context every pane read, so a dispatch aimed at pane A (a tab
 * activation, a pending session, a divider drag) re-rendered pane B's `SessionColumn` too and
 * `memo` bought nothing. Props identity cannot see that (a memo component re-rendered by a context
 * keeps its props object), so this counts real renders through React's commit hook
 * (`renderTracker.ts`).
 */
describe('a change in one pane does not render another (§7.2)', () => {
  function panes(): { a: string; b: string } {
    const cols = [...document.querySelectorAll<HTMLElement>('[data-testid="session-column"]')]
    const active = cols.find((c) => c.dataset.active === 'true')
    const other = cols.find((c) => c.dataset.active !== 'true')
    if (active === undefined || other === undefined) throw new Error('want two panes, one of them focused')
    return { a: active.dataset.columnId!, b: other.dataset.columnId! }
  }

  /** Two panes side by side, the focused one (A) holding two tabs, the other (B) one. */
  async function twoPanes(): Promise<{ a: string; b: string; fake: FakeApiary }> {
    const { fake } = await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await clickRowAction('Add worktree switcher', 'split-session-button')
    await until(() => document.querySelectorAll('[data-testid="session-column"]').length === 2)
    const ids = panes()
    // The next click opens in the focused pane, giving it a second tab. The pane is clicked by its
    // place among the panes: a locator built from the element's text also matched the Active
    // section, which lists the same session titles.
    const columns = [...document.querySelectorAll<HTMLElement>('[data-testid="session-column"]')]
    const focused = must(columns.find((c) => c.dataset.columnId === ids.a), 'pane A')
    await userEvent.click(page.getByTestId('session-column').nth(columns.indexOf(focused)))
    await userEvent.click(sidebarSession('Repo root session'))
    await until(() => focused.querySelectorAll('[data-testid="session-tab"]').length === 2)
    // The window reports its tabs 500 ms after the last change, and main's answer
    // (`activeTabsChanged`) renders every pane: wait for the report of all three tabs, or on a slow
    // machine it lands inside the next test's count.
    await until(() => (fake.callsTo('reportTabs').at(-1)?.[0] as unknown[] | undefined)?.length === 3)
    await panesQuiet()
    return { ...panes(), fake }
  }

  /** Neither pane has rendered for five frames: the opening clicks' own renders (late on a busy
   *  machine) are over, so a count that starts now sees only what the test does next. */
  async function panesQuiet(): Promise<void> {
    const renders = trackRenders('SessionColumnView')
    const total = (): number => [...renders.read().values()].reduce((a, b) => a + b, 0)
    for (let still = 0; still < 5;) {
      const before = total()
      await nextFrames(1)
      still = total() === before ? still + 1 : 0
    }
    renders.stop()
  }

  /** Two animation frames: the commit a dispatch caused, and any effect it scheduled, are done. */
  async function settle(): Promise<void> {
    await new Promise((r) => { requestAnimationFrame(r) })
    await new Promise((r) => { requestAnimationFrame(r) })
  }

  it('activating a tab in pane A renders pane A and not pane B', async () => {
    const { a, b } = await twoPanes()
    const inA = document.querySelector<HTMLElement>(`[data-column-id="${a}"]`)!
    const inactiveTab = [...inA.querySelectorAll<HTMLElement>('[data-testid="session-tab"]')]
      .find((t) => t.dataset.active !== 'true')!.querySelector<HTMLElement>('[role="tab"]')!
    const renders = trackRenders('SessionColumnView')
    await userEvent.click(inactiveTab)
    await settle()
    expect(renders.read().get(a) ?? 0).toBeGreaterThan(0)
    expect(renders.read().get(b) ?? 0).toBe(0)
    renders.stop()
  })

  it('a new pending session opened in pane A does not render pane B', async () => {
    const { a, b } = await twoPanes()
    const renders = trackRenders('SessionColumnView')
    const group = [...document.querySelectorAll<HTMLElement>('[data-testid="project-group"]')]
      .find((g) => g.querySelector('.project-label')?.textContent === 'work-a')!
    const plus = group.querySelector<HTMLElement>('[data-testid="new-session-button"]')!
    await userEvent.click(plus)
    await until(() => document.querySelectorAll(`[data-column-id="${a}"] [data-testid="session-tab"]`).length === 3)
    await settle()
    expect(renders.read().get(a) ?? 0).toBeGreaterThan(0)
    expect(renders.read().get(b) ?? 0).toBe(0)
    renders.stop()
  })

  it('the window coming back to the front renders neither pane when no branch changed', async () => {
    // Each pane re-reads its git status on window focus and on the focused tick; storing an equal
    // answer as a new object rendered every pane every few seconds, and made the test above fail
    // whenever a click in the full suite gave the page focus.
    const { a, b, fake } = await twoPanes()
    const reads = (): number => fake.callsTo('gitStatus').length
    const before = reads()
    const renders = trackRenders('SessionColumnView')
    window.dispatchEvent(new Event('focus'))
    await until(() => reads() >= before + 2)
    await settle()
    expect(renders.read().get(a) ?? 0).toBe(0)
    expect(renders.read().get(b) ?? 0).toBe(0)
    renders.stop()
  })

  it('dragging the divider between the panes renders neither', async () => {
    const { a, b } = await twoPanes()
    const renders = trackRenders('SessionColumnView')
    const divider = page.getByTestId('column-resizer').element()
    divider.focus()
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard('{ArrowRight}')
    await settle()
    expect(renders.read().get(a) ?? 0).toBe(0)
    expect(renders.read().get(b) ?? 0).toBe(0)
    renders.stop()
  })
})

/**
 * A resident pushes its status on every change of activity ("Searching sessions", "Reading …"),
 * many times a turn. Window-level code that subscribed to those statuses (the ⌘⇧Space shortcut was
 * first wired into AppWindow's own hook) re-rendered the whole window on each push; the badge and the
 * popup subscribe themselves, so a push renders only them.
 */
describe('a resident status push does not render the window', () => {
  it('AppWindow does not render while a resident works', async () => {
    const regent = {
      id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, model: 'sonnet', digestModel: 'haiku',
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00' }, pauseAboveUsagePercent: 70, permissionMode: 'auto' as const, digestLookback: null, options: {}, cycleEveryMinutes: null,
    }
    const { fake } = await renderApp({ settings: { residents: [regent] } })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await nextFrames(5)
    const renders = trackRenders('AppWindow', 'one')
    const status = (activity: string) => ({
      id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, state: 'working' as const, activity, phase: null, progress: null, onDuty: true,
      appearance: { glyph: 'bee' as const, palette: 'gold' as const, animation: 'halo' as const }, digest: null, digestPaused: null, usageGap: null, attention: null, pending: null, permissions: [], quickActions: [], setupNeeded: null, hasTickets: false, cycle: null, refusals: [],
    })
    for (const activity of ['Searching sessions', 'Reading CSV export', 'Opening CSV export', 'Writing']) {
      fake.emit('residentsChanged', [status(activity)])
      await until(() => document.querySelector('[data-testid="resident-badge-regent"]')?.textContent?.includes(activity) === true)
    }
    await nextFrames(2)
    expect(renders.read().get('one') ?? 0).toBe(0)
    renders.stop()
  })
})

describe('a tree refetch keeps unchanged rows identical (T3.5)', () => {
  async function sessionRowRenders(change: (fake: FakeApiary) => void): Promise<Map<string, number>> {
    const { fake } = await renderApp()
    await until(() => page.getByTestId('session-item').elements().length > 1)
    // The fake dates a session without a time from `Date.now()`, so pin them: a tree must be able
    // to come back identical.
    for (const s of fake.state.sessions) s.lastActiveAtMs ??= 1_700_000_000_000
    fake.emit('treeChanged')
    await nextFrames(8)
    const renders = trackRenders('SessionRowView', 'key')
    change(fake)
    fake.emit('treeChanged')
    await nextFrames(8)
    const counts = renders.read()
    renders.stop()
    return counts
  }

  it('commits no session row when the tree comes back identical', async () => {
    const counts = await sessionRowRenders(() => undefined)
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(0)
  })

  it('commits exactly the row whose title changed', async () => {
    let changed = ''
    const counts = await sessionRowRenders((fake) => {
      const s = must(fake.state.sessions[0])
      changed = s.sessionId
      s.title = 'A new title'
    })
    expect([...counts.keys()]).toEqual([changed])
  })
})
