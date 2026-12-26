import { afterEach, describe, expect, it } from 'vitest'
import { bounded, forgetStuck, frame, stuckPage } from './ui/pageWait'

const never = (): Promise<void> => new Promise(() => undefined)
const failure = (wait: Promise<unknown>): Promise<string> => wait.then(() => 'it ended', (e: unknown) => String(e))

afterEach(forgetStuck)

describe('a wait of a UI review', () => {
  it('that never ends fails with its name, where it was, and what the page and the browser say', async () => {
    await frame()
    const said = await failure(bounded('moving the pointer', '"a menu", paper at 620 px', never, 100))
    expect(said).toContain('Stuck: moving the pointer did not end in 0.1 s ("a menu", paper at 620 px)')
    expect(said).toMatch(/The page: document visible, .*last frame seen \d+\.\d s ago; a new frame within 2 s: yes \(in the page around the test: yes\)/)
    expect(said).toMatch(/\d+ running animation\(s\).*the browser is connected, has \d+ page\(s\) and answers Playwright \(visible\)/)
  })

  it('names the animations that run', async () => {
    const box = document.createElement('div')
    document.body.append(box)
    const spin = box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000, iterations: Infinity })
    const said = await failure(bounded('a frame', 'here', never, 100))
    spin.cancel()
    box.remove()
    expect(said).toContain('1 running animation(s) (Animation)')
  })

  it('is remembered for the scenarios after it, and a second one gives the page up', async () => {
    expect(stuckPage()).toBeNull()
    await failure(bounded('open', 'first', never, 50))
    expect(stuckPage()).toEqual({ at: 'open, first', again: true })
    await failure(bounded('a frame', 'second', never, 50))
    expect(stuckPage()).toEqual({ at: 'open, first', again: false })
  })

  it('that ends or fails in time is left as it is', async () => {
    expect(await bounded('open', 'here', () => Promise.resolve(3))).toBe(3)
    expect(await failure(bounded('open', 'here', () => Promise.reject(new Error('no such button'))))).toBe('Error: no such button')
    expect(stuckPage()).toBeNull()
  })
})
