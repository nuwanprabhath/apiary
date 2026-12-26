import { describe, it, expect, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { fakePet, type FakeApiary } from './fakeApiary'
import { clickPet, drag, sidebarSession, stays, until } from './helpers'
import type { BrainOptions } from '@shared/pets/brain'
import type { PetsState } from '@shared/pets/state'
import { setTestSeams } from '../../src/renderer/state/testSeams'
import type { ActiveTabPayload } from '@shared/domain/tabs'
import { must } from './must'

/**
 * The pets in the window: where they may be, what dragging and the menu do, chatting, and that
 * they react to Claude — through the real brain worker.
 */
function out(fake: FakeApiary, state: Partial<PetsState> = {}): void {
  fake.state.pets = { enabled: true, generating: false, arrival: null, pets: [fakePet('pip', { size: 64 })], ...state }
  fake.emit('petsChanged', fake.state.pets)
}

const rect = (sel: string): DOMRect => document.querySelector(sel)!.getBoundingClientRect()
const pet = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="pet"]')!

describe('pets', () => {
  it('there is no layer, and no worker, until pets are on with one out', async () => {
    const { fake } = await renderApp()
    await expect.element(page.getByTestId('sidebar')).toBeVisible()
    expect(document.querySelector('[data-testid="pet-layer"]')).toBeNull()
    out(fake, { enabled: false })
    out(fake, { pets: [fakePet('pip', { active: false })] })
    await expect.element(page.getByTestId('sidebar')).toBeVisible()
    expect(document.querySelector('[data-testid="pet-layer"]')).toBeNull()
    expect(document.querySelector('[data-testid="status-bar"]')).toBeNull()
  })

  it('a pet out stands on the status bar, which is drawn for it even with nothing else on it', async () => {
    const { fake } = await renderApp()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await expect.element(page.getByTestId('status-bar')).toBeVisible()
    const floor = rect('[data-testid="status-bar-floor"]')
    await until(() => {
      const p = pet().getBoundingClientRect()
      return Math.abs(p.bottom - (floor.bottom - 2)) <= 1 && p.left >= floor.left - 1 && p.right <= floor.right + 1
    })
  })

  it('dragged to the rail it stays there, is remembered, and comes back down when the sidebar opens', async () => {
    const { fake } = await renderApp()
    await userEvent.click(page.getByTestId('sidebar-hide'))
    await expect.element(page.getByTestId('sidebar-rail')).toBeVisible()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    const rail = rect('[data-testid="sidebar-rail"]')
    const p = pet().getBoundingClientRect()
    await drag(pet(), rail.x + rail.width / 2 - (p.x + p.width / 2), rail.y + rail.height / 2 - (p.y + p.height / 2), 10)
    await expect.poll(() => fake.callsTo('petUpdate').at(-1)).toEqual(['pip', { place: { region: 'rail', at: expect.any(Number) as number } }])
    await expect.element(page.getByTestId('pet')).toHaveAttribute('data-region', 'rail')
    await userEvent.click(page.getByTestId('sidebar-show'))
    await expect.element(page.getByTestId('pet')).toHaveAttribute('data-region', 'bar')
  })

  it('"Move to" lists the other local windows by number and tab title, and choosing one moves the pet', async () => {
    const { fake } = await renderApp()
    fake.state.appWindows = [
      { number: 1, title: 'This one', focused: true, minimized: false, remoteHost: null },
      { number: 2, title: 'Fix CSV export', focused: false, minimized: false, remoteHost: null },
      { number: 3, title: 'Apiary', focused: false, minimized: false, remoteHost: null },
      { number: 4, title: 'Remote one', focused: false, minimized: false, remoteHost: 'work' },
    ]
    fake.emit('appWindowsChanged')
    out(fake, { pets: [fakePet('pip', { size: 64, window: 1 })] })
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await clickPet('right')
    await userEvent.click(page.getByRole('menuitem', { name: 'Move to' }))
    await expect.element(page.getByRole('menuitem', { name: 'Window 3', exact: true })).toBeVisible()
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent)
    expect(labels).toContain('Window 2 — Fix CSV export')
    expect(labels.filter((l) => l?.startsWith('Window'))).toHaveLength(2)
    await userEvent.click(page.getByRole('menuitem', { name: 'Window 2 — Fix CSV export' }))
    expect(fake.callsTo('petMoveTo')).toEqual([['pip', 2]])
    await expect.poll(() => document.querySelector('[data-testid="pet"]')).toBeNull()
  })

  it('"Move to" is disabled when there is no other window', async () => {
    const { fake } = await renderApp()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await clickPet('right')
    await expect.element(page.getByRole('menuitem', { name: 'Move to (no other window)' })).toBeDisabled()
  })

  it('right-click offers sizes, sleep, putting it away and its settings', async () => {
    const { fake } = await renderApp()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await clickPet('right')
    await expect.element(page.getByTestId('pet-menu')).toBeVisible()
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'Large' }))
    expect(fake.callsTo('petUpdate').at(-1)).toEqual(['pip', { size: 92 }])
    await expect.poll(() => pet().getBoundingClientRect().width).toBe(92)

    await clickPet('right')
    await userEvent.click(page.getByRole('menuitem', { name: 'Put Pip away' }))
    await expect.poll(() => document.querySelector('[data-testid="pet"]')).toBeNull()
    expect(fake.callsTo('petUpdate').at(-1)).toEqual(['pip', { active: false }])
  })

  it('a resize that main refuses is shown; the pet keeps its size', async () => {
    const { fake } = await renderApp()
    fake.override('petUpdate', () => Promise.reject(new Error('disk full')))
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await clickPet('right')
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'Large' }))
    await expect.poll(() => document.querySelector('[data-testid="notification-message"]')?.textContent)
      .toBe('Could not resize the pet: disk full')
    expect(pet().getBoundingClientRect().width).toBe(64)
  })

  it('a drop whose save fails is logged, not shown', async () => {
    const { fake } = await renderApp()
    fake.override('petUpdate', () => Promise.reject(new Error('disk full')))
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    const p = pet().getBoundingClientRect()
    await drag(pet(), -40, 0, 10)
    await expect.poll(() => fake.callsTo('petUpdate').length).toBeGreaterThan(0)
    await expect.poll(() => fake.callsTo('logWrite').some((a) => a[2] === 'background task failed')).toBe(true)
    expect(document.querySelector('[data-testid="notification-message"]')).toBeNull()
    expect(p.width).toBe(64)
  })

  it('draws only the pets out in this window: one in another window, or in none, is not drawn here', async () => {
    const { fake } = await renderApp()
    out(fake, { pets: [fakePet('mine', { window: 1 }), fakePet('theirs', { window: 2 }), fakePet('nowhere', { window: null })] })
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await stays(() => [...document.querySelectorAll('[data-testid="pet"]')].map((p) => p.getAttribute('data-pet-id')).join() === 'mine', 500, 'only this window\'s pet to be drawn')
  })

  it('released outside the window, a pet is handed to main to move, and walks back when it stays', async () => {
    const { fake } = await renderApp()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await until(() => pet().getBoundingClientRect().bottom > window.innerHeight - 40)
    const before = pet().getBoundingClientRect()
    await drag(pet(), 0, window.innerHeight, 10)
    await expect.poll(() => fake.callsTo('petDropOutside')).toEqual([['pip']])
    // Over no other window main says it stays: no place is saved, and it is back where it was.
    expect(fake.callsTo('petUpdate')).toEqual([])
    await until(() => Math.abs(pet().getBoundingClientRect().left - before.left) <= 1 && Math.abs(pet().getBoundingClientRect().top - before.top) <= 1)
  })

  it('a pet dropped in from another window lands at the nearest spot to the drop point, and that spot is saved', async () => {
    const { fake } = await renderApp()
    await userEvent.click(page.getByTestId('sidebar-hide'))
    await expect.element(page.getByTestId('sidebar-rail')).toBeVisible()
    const rail = rect('[data-testid="sidebar-rail"]')
    out(fake, { pets: [fakePet('pip', { window: 1, place: { region: 'bar', at: 0.9 } })], arrival: { id: 'pip', window: 1, x: rail.x + rail.width / 2, y: rail.y + rail.height / 2, seq: 1 } })
    await expect.element(page.getByTestId('pet')).toHaveAttribute('data-region', 'rail')
    await expect.poll(() => fake.callsTo('petUpdate').at(-1)).toEqual(['pip', { place: { region: 'rail', at: expect.any(Number) as number } }])
  })

  it('clicking a pet opens a chat with it', async () => {
    const { fake } = await renderApp()
    fake.state.petReply = 'I love diffs!'
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    await clickPet()
    await expect.element(page.getByTestId('pet-chat')).toBeVisible()
    await userEvent.type(page.getByTestId('pet-chat-input'), 'what do you like?{Enter}')
    const said = (): string[] => [...document.querySelectorAll('[data-testid="pet-chat-line"]')].map((l) => l.textContent)
    await expect.poll(said).toEqual(['what do you like?', 'I love diffs!'])
    expect(fake.callsTo('petChat')).toEqual([['pip', 'what do you like?']])
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => document.querySelector('[data-testid="pet-chat"]')).toBeNull()
  })

  it('works from the keyboard alone: focus a pet, Enter or Space to chat, Shift+F10 for its menu', async () => {
    const { fake } = await renderApp()
    fake.state.petReply = 'Hi!'
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    // A pet is a button for assistive tech, so it has to be reachable and operable like one.
    expect(pet().getAttribute('role')).toBe('button')
    expect(pet().tabIndex).toBe(0)
    pet().focus()
    expect(document.activeElement).toBe(pet())

    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByTestId('pet-chat')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => document.querySelector('[data-testid="pet-chat"]')).toBeNull()

    pet().focus()
    await userEvent.keyboard(' ')
    await expect.element(page.getByTestId('pet-chat')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => document.querySelector('[data-testid="pet-chat"]')).toBeNull()

    pet().focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await expect.element(page.getByTestId('pet-menu')).toBeVisible()
    expect(document.activeElement?.getAttribute('data-testid')).toBe('context-menu-chat')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect.poll(() => fake.callsTo('petUpdate').at(-1)).toEqual(['pip', { size: expect.any(Number) as number }])
    await expect.poll(() => document.querySelector('[data-testid="pet-menu"]')).toBeNull()
    // Closing the menu hands focus back to the pet.
    expect(document.activeElement).toBe(pet())
  })

  it('pipes up when Claude starts working, through the brain in its worker', async () => {
    const { fake } = await renderApp()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    const running: ActiveTabPayload = { windowNumber: 1, key: 'session-a', view: 'terminal', status: 'running', provider: 'claude', label: null }
    fake.state.tabs = [running]
    fake.emit('activeTabsChanged')
    await expect.element(page.getByTestId('pet-bubble')).toBeVisible()
    expect(must(fake.state.pets.pets[0]).spec.lines.working).toContain(document.querySelector('[data-testid="pet-bubble"]')!.textContent)
    await page.screenshot({ path: '../../test-results/pets/in-app.png' })
    await expect.poll(() => document.querySelector('[data-testid="pet"] .pet-sprite')?.getAttribute('data-activity')).toBe('watch')
  })

  it('costs the page a few DOM changes a second at most: walking and breathing are the compositor\'s', async () => {
    const { fake } = await renderApp()
    out(fake, { pets: [fakePet('a'), fakePet('b'), fakePet('c')] })
    await expect.poll(() => document.querySelectorAll('[data-testid="pet"]').length).toBe(3)
    let changes = 0
    const observer = new MutationObserver((records) => { changes += records.length })
    observer.observe(document.querySelector('[data-testid="pet-layer"]')!, { subtree: true, childList: true, attributes: true, characterData: true })
    // Three pets for two seconds: a command now and then per pet, each touching a handful of
    // attributes. A per-frame loop would be thousands. A rate over a window is the measurement.
    await stays(() => changes < 60, 2000, 'three pets to cost under 30 DOM changes a second')
    observer.disconnect()
  })

  it('a right-click finds a pet that walked off as the pointer reached it', async () => {
    const { fake } = await renderApp()
    out(fake)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    // The brain's walk at its worst moment: after the click was aimed, before the button is down.
    pet().addEventListener('pointerover', () => { pet().style.translate = '200px 0' }, { once: true })
    await clickPet('right')
    await until(() => document.querySelector('[data-testid="pet-menu"]') !== null)
  })

  /** Scenes and remarks in seconds, not minutes (the brain's test seam). */
  function quickBrain(options: BrainOptions): void {
    setTestSeams({ petBrainOptions: options })
    onTestFinished(() => { setTestSeams({ petBrainOptions: undefined }) })
  }

  /** The session's status as every window reports it — fixed, since the app reports its own tabs too. */
  function claudeIs(fake: FakeApiary, key: string, status: ActiveTabPayload['status']): void {
    fake.override('activeTabs', async () => [{ windowNumber: 1, key, view: 'transcript', status, provider: 'claude', label: null }])
    fake.emit('activeTabsChanged')
  }

  async function openPane(fake: FakeApiary): Promise<{ key: string; pane: DOMRect }> {
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    const key = fake.state.sessions.find((s) => s.title === 'Fix CSV export bug')!.sessionId
    await expect.poll(() => document.querySelector(`[data-testid="session-column"][data-session-key="${key}"]`)).not.toBeNull()
    return { key, pane: document.querySelector(`[data-session-key="${key}"]`)!.getBoundingClientRect() }
  }

  /**
   * A pet that starts a short walk from under the pane's middle, where a remark is made: from the
   * default spot, the walk at its pace took a dozen seconds before anything was said.
   */
  function outBeside(fake: FakeApiary, pane: DOMRect): void {
    const at = (pane.left + pane.width / 2 - 80) / document.documentElement.clientWidth
    out(fake, { pets: [fakePet('pip', { size: 64, place: { region: 'bar', at } })] })
  }

  it('an Antigravity title is not sent', async () => {
    const { fake } = await renderApp()
    const claude = must(fake.state.sessions.find((s) => s.title === 'Fix CSV export bug'), 'the Claude session')
    const other = must(fake.state.sessions.find((s) => s.sessionId !== claude.sessionId), 'another session')
    // Both open, so both tabs have a title here.
    for (const s of [claude, other]) {
      await userEvent.click(sidebarSession(s.title))
      await expect.poll(() => document.querySelector(`[data-testid="session-column"][data-session-key="${s.sessionId}"]`)).not.toBeNull()
    }
    const tab = { windowNumber: 1, view: 'transcript' as const, status: 'running' as const, label: null }
    fake.override('activeTabs', async () => [
      { ...tab, key: claude.sessionId, provider: 'claude' as const },
      { ...tab, key: other.sessionId, provider: 'antigravity' as const },
    ])
    fake.emit('activeTabsChanged')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    onTestFinished(() => { vi.useRealTimers() })
    out(fake)
    await vi.waitFor(() => { expect(document.querySelector('[data-testid="pet"]')).not.toBeNull() })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fake.callsTo('petVoice')[0]?.[1]).toMatchObject({ titles: [claude.title], working: 1 })
  })

  it('while a session works, a pet goes under it, looks, and says what it makes of what Claude is doing', { timeout: 30_000 }, async () => {
    quickBrain({ commentEveryMs: [800, 1000] })
    const { fake } = await renderApp()
    const { key, pane } = await openPane(fake)
    fake.state.petActions = { [key]: 'Edit: csvWriter.ts' }
    fake.state.petComment = 'Careful with that buffer!'
    outBeside(fake, pane)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    claudeIs(fake, key, 'running')
    await expect.poll(() => [...document.querySelectorAll('[data-testid="pet-bubble"]')].map((b) => b.textContent), { timeout: 25_000 }).toContain('Careful with that buffer!')
    expect(fake.callsTo('petComment')[0]).toEqual(['pip', 'Edit: csvWriter.ts'])
  })

  it('what a pet knows of Claude\'s work follows main\'s pushes: a later remark uses the newer action, with no poll', { timeout: 40_000 }, async () => {
    quickBrain({ commentEveryMs: [800, 1000] })
    const { fake } = await renderApp()
    const { key, pane } = await openPane(fake)
    fake.state.petActions = { [key]: 'Edit: first.ts' }
    fake.state.petComment = 'Hm.'
    outBeside(fake, pane)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    claudeIs(fake, key, 'running')
    await expect.poll(() => fake.callsTo('petComment').length, { timeout: 25_000 }).toBeGreaterThan(0)
    expect(fake.callsTo('petComment')[0]).toEqual(['pip', 'Edit: first.ts'])
    // Claude moves on, and main says the tabs changed. The old 10 s poll would take its time.
    fake.state.petActions = { [key]: 'Bash: Run the tests' }
    fake.emit('activeTabsChanged')
    await expect.poll(() => fake.callsTo('petComment').some((c) => c[1] === 'Bash: Run the tests')).toBe(true)
  })

  it('when a session finishes, a pet runs under its pane and points at it', { timeout: 30_000 }, async () => {
    const { fake } = await renderApp()
    const { key, pane } = await openPane(fake)
    outBeside(fake, pane)
    await expect.element(page.getByTestId('pet')).toBeVisible()
    claudeIs(fake, key, 'running')
    // The brain has to see Claude working before it can see it stop.
    await expect.poll(() => document.querySelector('[data-testid="pet"] .pet-sprite')?.getAttribute('data-activity')).toBe('watch')
    claudeIs(fake, key, 'idle')
    await expect.poll(() => document.querySelector('[data-testid="pet"] .pet-sprite')?.getAttribute('data-activity'), { timeout: 20_000 }).toBe('point')
    const p = pet().getBoundingClientRect()
    const middle = p.left + p.width / 2
    expect(middle).toBeGreaterThan(pane.left)
    expect(middle).toBeLessThan(pane.right)
  })

  it('every so often the pets put on a scene together', { timeout: 60_000 }, async () => {
    quickBrain({ sceneEveryMs: [1500, 2000] })
    const { fake } = await renderApp()
    // Near each other: they walk to where the scene is, at their own pace.
    const near = (at: number) => ({ size: 44 as const, place: { region: 'bar' as const, at } })
    out(fake, { pets: [fakePet('a', near(0.45)), fakePet('b', near(0.5))] })
    const SCENE = new Set(['catch', 'tennis', 'carry', 'eat', 'drink', 'fish', 'read', 'drive', 'climb', 'parachute'])
    await expect.poll(() => [...document.querySelectorAll('[data-testid="pet"] .pet-sprite')].some((s) => SCENE.has(s.getAttribute('data-activity') ?? '')), { timeout: 50_000 }).toBe(true)
  })
})
