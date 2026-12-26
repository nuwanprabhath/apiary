/**
 * `reviewUi`: the UI quality gate for one state of the app. For each theme and window width it
 * applies the theme, resizes the window, runs the audit (./audit.ts) and takes a screenshot into
 * `ui-review/` at the repo root. Any audit violation fails the test, listed with the element and
 * the screenshot it is in.
 *
 * The screenshots are for eyes: the lead reviews them against .claude/skills/ui-review/SKILL.md,
 * and `npm run ui:review` lays them out on one page (`ui-review/index.html`). A UI change is not
 * done until its states are in a scenario under tests/component/ui/ and have been looked at.
 *
 * Opening a state (a menu, a find bar, a narrow pane) is the scenario's job: pass it as `open`, so
 * it runs again after each resize and theme change, as a person would see it.
 */
import { mountedFake } from '../renderApp'
import { page } from 'vitest/browser'
import { afterEach, beforeEach, expect, inject, vi } from 'vitest'
import { BUILTIN_THEMES } from '@shared/theme/builtins'
import type { ThemeSpec } from '@shared/theme/spec'
import { applyTheme } from '../../../src/renderer/theme/applyTheme'
import { auditUi, type UiViolation } from './audit'
import { mouse } from '../helpers'
import { bounded, frame, pageState, stuckPage, WAIT_LIMITS } from './pageWait'
import known from './knownDefects.allow.json'

declare module 'vitest' {
  export interface ProvidedContext {
    /** Save every scenario state's screenshot (`npm run ui:review`), not only the failing ones. */
    uiShots: boolean
  }
}

const SHOTS = inject('uiShots')

/**
 * A scenario's time limit, for every test in a file that imports this one. A scenario is a dozen
 * or more full passes (each theme at each width, and some call `reviewUi` twice), each waiting on
 * real frames: the heaviest take 5-8 s on a fast machine, so Vitest's 15 s default for browser
 * tests left them no room on a slow one. On the nightly run at 60% CPU a pass is about seven times
 * slower while every wait inside it still ends within its own bound. Every wait in a pass ends on
 * its condition or at a limit of its own (`bounded`), so this one only catches a scenario that hangs
 * in its own steps.
 */
vi.setConfig({ testTimeout: 120_000 })

/** What every pass needs of the page: it gets a size, moves the pointer and sees a frame. */
async function pageWorks(limit: number): Promise<void> {
  await bounded('sizing the window', 'before the scenario', () => page.viewport(1400, 900), limit)
  await bounded('moving the pointer', 'before the scenario', () => mouse.move(1, 1), limit)
  await bounded('a frame', 'before the scenario', frame, limit)
}

// A page that got stuck is asked again before each scenario after it, in this file and the next ones: one
// that is still stuck, or was twice, fails them in seconds, where each would wait out its own time.
beforeEach(async () => {
  const stuck = stuckPage()
  if (stuck === null) return
  const refuse = (cause?: unknown): never => { throw new Error(`Not checked: this page got stuck before: ${stuck.at}.`, { cause }) }
  if (!stuck.again) refuse()
  await pageWorks(WAIT_LIMITS.recheck).catch(refuse)
})
afterEach(async ({ task }) => {
  if (task.result?.errors?.some((e) => e.name === 'TestTimeoutError') === true) console.warn(`"${task.name}" ran out of time. The page: ${await pageState()}.`)
})

/**
 * Defects that predate the gate, by scenario: `"<rule> <where>": "<reason>"`. Shrink-only, like
 * every baseline here: fix the defect and delete its line; an entry the audit no longer finds
 * fails the scenario until it is deleted. Never add one (root CLAUDE.md, "Guard layer").
 */
const KNOWN: Readonly<Record<string, Readonly<Record<string, string>>>> = known

export type ReviewTheme = 'default' | 'paper' | 'glass'

/**
 * The window widths a scenario may be checked at: the narrow floor (620, a detached window or a
 * split pane), the steps the scenarios share, and wide. Not any number: in 1.41 three agents moved a
 * scenario to whatever width made the audit pass (700 px twice), and one of the defects that hid
 * failed CI on Linux's wider fonts. A failing width is a defect to fix, not a width to change.
 */
export type UiWidth = 620 | 760 | 900 | 1000 | 1400

export interface ReviewOptions {
  /** Window widths to check at, besides the 620 px floor every scenario gets. Default: 900 and 1400. */
  widths?: UiWidth[]
  height?: number
  themes?: ReviewTheme[]
  /** Brings the state on screen; runs after every resize and theme change. */
  open?: () => Promise<void>
  /** Puts it away again before the next pass (Escape a menu). */
  close?: () => Promise<void>
  /** Audit only inside this element (the default is the whole window). */
  within?: () => Element | null
}

/** Every scenario is also checked here, whatever it asks for. */
const NARROW: UiWidth = 620
const DEFAULT_WIDTHS: UiWidth[] = [900, 1400]

/** Where every visible element is, as one string: equal on consecutive frames means laid out. */
function layoutSignature(): string {
  const parts: string[] = []
  // Layout boxes, not painted ones: a spinning icon's transform changes every frame and would never
  // read as settled.
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    if (!(el instanceof HTMLElement) || el.offsetWidth === 0) continue
    parts.push(`${String(el.offsetLeft)},${String(el.offsetTop)},${String(el.offsetWidth)},${String(el.offsetHeight)}`)
  }
  return parts.join(';')
}

/**
 * Waits until nothing has moved for 4 frames (at most 3 s). A fixed few frames was not enough on a
 * loaded machine: the toolbar's overflow fit (a ResizeObserver) had not run yet, so the audit saw a
 * transient layout and reported real defects as fixed.
 */
async function settledLayout(): Promise<void> {
  const deadline = performance.now() + 3000
  let last = layoutSignature()
  let still = 0
  while (still < 4 && performance.now() < deadline) {
    await frame()
    const now = layoutSignature()
    still = now === last ? still + 1 : 0
    last = now
  }
  await finiteAnimationsDone(deadline)
}

/**
 * Waits for every transition and finite animation to end (an infinite one never does, and is left
 * running). Boxes stop moving before colours do: a button turning from primary to plain fades for
 * 0.1 s, and on the nightly's 60% CPU the audit read its contrast halfway (1.93:1, #45).
 */
async function finiteAnimationsDone(deadline: number): Promise<void> {
  const finite = (a: Animation): boolean => a.playState === 'running'
    && Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)
  while (document.getAnimations().some(finite) && performance.now() < deadline) await frame()
}

function themeSpec(theme: ReviewTheme): ThemeSpec | null {
  if (theme === 'default') return null
  const found = BUILTIN_THEMES.find((t) => t.id === `builtin:${theme}`)
  if (found === undefined) throw new Error(`no built-in theme ${theme}`)
  return found.spec
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/** Check one UI state at each width and theme; fail on any audit violation. */
export async function reviewUi(name: string, opts: ReviewOptions = {}): Promise<void> {
  // The narrow floor is never optional: a split pane or a detached window is that narrow, and a
  // scenario that left it out hid defects there (19 scenarios failed at 620 px when first made to
  // check it, in 1.42).
  const widths = [...new Set<UiWidth>([NARROW, ...(opts.widths ?? DEFAULT_WIDTHS)])]
  const themes = opts.themes ?? ['default', 'paper', 'glass']
  const height = opts.height ?? 820
  const found: Array<UiViolation & { shot: string }> = []
  for (const theme of themes) {
    applyTheme(themeSpec(theme))
    for (const width of widths) {
      const where = `"${name}", ${theme} at ${String(width)} px`
      const settle = (): Promise<void> => bounded('a frame, while the layout settles', where, settledLayout)
      await bounded('sizing the window', where, () => page.viewport(width, height))
      // Park the pointer in the window's corner: left where the scenario last clicked (a sidebar row),
      // it opened that row's hover card over the state under review. A scenario that is about a
      // hover moves the pointer again in its own `open`.
      await bounded('moving the pointer', where, () => mouse.move(1, height - 1))
      await settle()
      if (opts.open !== undefined) {
        await bounded('open', where, opts.open, WAIT_LIMITS.open)
        await settle()
      }
      // A real window is widened to fit its panes (`requireWindowWidth`), so a layout too wide for
      // this width is checked at the width the app asked for, never in a window it cannot have.
      const needed = mountedFake()?.state.requiredWindowWidth ?? null
      if (needed !== null && needed > width) {
        await bounded('sizing the window', where, () => page.viewport(needed, height))
        await settle()
      }
      const shot = `${slug(name)}--${theme}-${String(width)}.png`
      const root = opts.within?.() ?? document.body
      const violations = auditUi(root)
      // A screenshot costs about a third of a scenario's time: taken for `npm run ui:review`, and
      // for a state the audit fails, so the failure names a picture of it.
      if (SHOTS || violations.length > 0) await bounded('the screenshot', where, () => page.screenshot({ path: `../../../ui-review/shots/${shot}`, scale: 'device' } as Parameters<typeof page.screenshot>[0]))
      for (const v of violations) found.push({ ...v, shot })
      if (opts.close !== undefined) await bounded('close', where, opts.close, WAIT_LIMITS.open)
    }
  }
  applyTheme(null)
  const knownHere = KNOWN[name] ?? {}
  const seen = new Set(found.map((v) => `${v.rule} ${v.where}`))
  const fresh = found.filter((v) => knownHere[`${v.rule} ${v.where}`] === undefined)
  const report = [...new Set(fresh.map((v) => `  ${v.rule}: ${v.where}: ${v.detail}  (${v.shot})`))]
  const stale = Object.keys(knownHere).filter((k) => !seen.has(k))
  expect(report.length, `UI audit of "${name}" found ${String(report.length)} defect(s); screenshots in ui-review/shots/:\n${report.join('\n')}\n`).toBe(0)
  expect(stale, `Fixed, so delete from tests/component/ui/knownDefects.allow.json under "${name}":\n${stale.join('\n')}\n`).toEqual([])
}
