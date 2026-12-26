/**
 * Every wait of a UI review ends: on what it waits for, or at a limit with an error that names the
 * wait and says what state the page was in. A page can stop drawing frames, or a call to the browser
 * can go unanswered, and a bare `await` then says nothing until the scenario's own time runs out.
 */
import { commands } from 'vitest/browser'

/** Far above what one wait takes on the nightly's starved machine (a whole pass is about 2 s there). */
export const WAIT_LIMITS = { step: 30_000, open: 60_000, recheck: 5000 }

// Kept from before a scenario can put a fake clock in their place.
const now = Date.now.bind(Date)
const inThisFrame = window.requestAnimationFrame.bind(window)
const outside = window.parent
const aroundIt = outside.requestAnimationFrame.bind(outside)

const loaded = now()
let lastFrame: number | null = null

/** The next animation frame of the test's page. */
export function frame(): Promise<void> {
  return new Promise((resolve) => { inThisFrame(() => { lastFrame = now(); resolve() }) })
}

/** Whether `wait` ends within `ms`; a real clock, whatever the scenario did to `setTimeout`. */
async function endsWithin(ms: number, wait: Promise<unknown>): Promise<boolean> {
  const late = new Promise<false>((resolve) => {
    AbortSignal.timeout(ms).addEventListener('abort', () => { resolve(false) }, { once: true })
  })
  return Promise.race([wait.then(() => true, () => true), late])
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

/** What the page says of itself, in one line: enough to tell a page without frames from a browser that does not answer. */
export async function pageState(): Promise<string> {
  const look = 2000
  const browser = commands.browserAnswers()
  const [here, around, node] = await Promise.all([
    endsWithin(look, frame()),
    endsWithin(look, new Promise<void>((resolve) => { aroundIt(() => { resolve() }) })),
    endsWithin(look * 5, browser),
  ])
  const running = document.getAnimations().filter((a) => a.playState === 'running')
  const names = [...new Set(running.map((a) => (a instanceof CSSAnimation ? a.animationName : a.constructor.name)))]
  return [
    `document ${document.visibilityState}, ${document.hasFocus() ? 'focused' : 'not focused'}`,
    lastFrame === null ? `no frame seen in ${seconds(now() - loaded)}` : `last frame seen ${seconds(now() - lastFrame)} ago`,
    `a new frame within 2 s: ${here ? 'yes' : 'no'} (in the page around the test: ${around ? 'yes' : 'no'})`,
    `${String(running.length)} running animation(s)${names.length > 0 ? ` (${names.slice(0, 6).join(', ')})` : ''}`,
    node ? await browser.catch((e: unknown) => `the browser refused: ${String(e)}`) : 'the test server does not answer',
  ].join('; ')
}

/** The waits this page got stuck in. Kept for the files after this one: they get the same page with a new frame in it. */
const STUCK = 'ui-review-stuck'
const stuckWaits = (): string[] => (sessionStorage.getItem(STUCK) ?? '').split('\n').filter((l) => l !== '')

/** The first wait this page got stuck in, and whether to ask it again: a page that worked after one and got stuck once more is given up. */
export function stuckPage(): { at: string; again: boolean } | null {
  const [at, ...more] = stuckWaits()
  return at === undefined ? null : { at, again: more.length === 0 }
}
/** For a test that got a page stuck on purpose. */
export const forgetStuck = (): void => { sessionStorage.removeItem(STUCK) }

/** Runs `wait`; past `limit` it fails with the wait's name, where it was, and the state of the page. */
export async function bounded<T>(what: string, where: string, wait: () => Promise<T>, limit = WAIT_LIMITS.step): Promise<T> {
  const running = wait()
  if (await endsWithin(limit, running)) return running
  sessionStorage.setItem(STUCK, [...stuckWaits(), `${what}, ${where}`].join('\n'))
  throw new Error(`Stuck: ${what} did not end in ${seconds(limit)} (${where}).\nThe page: ${await pageState()}.`)
}
