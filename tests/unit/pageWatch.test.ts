import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchPage } from '../component/pageWatch'

/** A page whose answers the test decides. */
function fakePage(evaluate: () => Promise<unknown>) {
  let closed = false
  const close = vi.fn(() => { closed = true; return Promise.resolve() })
  return { evaluate: vi.fn(evaluate) as never, close, isClosed: () => closed }
}

describe('the watch on a test page', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('closes a page that runs no code any more, naming the file it is in now', async () => {
    const said: string[] = []
    const page = fakePage(() => new Promise(() => undefined))
    watchPage(page, 'first.ui.test.tsx', { whereItIs: () => Promise.resolve('  look 1: spin (a.ts:3:1)'), say: (line) => { said.push(line) }, every: 1000, silentFor: 5000 })
    watchPage(page, 'second.ui.test.tsx', { whereItIs: () => Promise.resolve('  look 1: spin (a.ts:3:1)'), say: (line) => { said.push(line) }, every: 1000, silentFor: 5000 })
    await vi.advanceTimersByTimeAsync(5900)
    expect(page.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(page.close).toHaveBeenCalledOnce()
    expect(said.join('')).toContain('Stuck: the page running second.ui.test.tsx has run no code for 5 s')
    expect(said.join('')).toContain('look 1: spin (a.ts:3:1)')
    expect(said).toHaveLength(2)
  })

  it('closes the page also when nobody can say where it is', async () => {
    const said: string[] = []
    const page = fakePage(() => new Promise(() => undefined))
    watchPage(page, 'a.ui.test.tsx', { whereItIs: () => Promise.reject(new Error('gone')), say: (line) => { said.push(line) }, every: 1000, silentFor: 5000 })
    await vi.advanceTimersByTimeAsync(7000)
    expect(page.close).toHaveBeenCalledOnce()
    expect(said.join('')).toContain('could not be asked: Error: gone')
  })

  it('ends the run when the browser does not close the page', async () => {
    const giveUp = vi.fn()
    const page = { ...fakePage(() => new Promise(() => undefined)), close: () => new Promise<void>(() => undefined) }
    watchPage(page, 'a.ui.test.tsx', { say: () => undefined, giveUp, every: 1000, silentFor: 5000 })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(giveUp).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    expect(giveUp).toHaveBeenCalledOnce()
  })

  it('leaves alone a page that answers, however late, and stops with a page that closed', async () => {
    const answers: (() => void)[] = []
    const page = fakePage(() => new Promise<void>((resolve) => { answers.push(resolve) }))
    watchPage(page, 'slow.ui.test.tsx', { say: () => undefined, every: 1000, silentFor: 5000 })
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(4500)
      answers.pop()?.()
    }
    expect(answers).toEqual([])
    expect(page.close).not.toHaveBeenCalled()
    await page.close()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(vi.getTimerCount()).toBe(0)
  })
})
