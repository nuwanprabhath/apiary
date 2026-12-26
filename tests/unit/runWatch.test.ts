import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Page } from 'playwright'
import { followPage, followRequest, runWatch } from '../component/runWatch'

const file = (name: string) => ({ moduleId: `${process.cwd()}/${name}` }) as never

/** A page with one test frame, which never gets the size 1400x900. */
function fakePage() {
  const close = vi.fn(() => Promise.resolve())
  const frame = (url: string) => ({ url: () => url })
  const setViewportSize = ({ width }: { width: number }) => (width === 1400 ? new Promise<void>(() => undefined) : Promise.resolve())
  const page = { close, setViewportSize, isClosed: () => false, frames: () => [frame('http://localhost:1/'), frame('http://localhost:1/tester?file=b')] }
  return { page: page as unknown as Page, close }
}

/** A request to the test server; the emitter's `close` is its answer. */
function request(url: string): EventEmitter {
  const res = new EventEmitter()
  const next = vi.fn()
  followRequest({ url }, res as never, next)
  expect(next).toHaveBeenCalledOnce()
  return res
}

describe('the watch on a component run', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('ends a run stuck on loading a file, naming the file and the request without an answer', async () => {
    const said: string[] = []
    const giveUp = vi.fn()
    const { page, close } = fakePage()
    followPage(page)
    const watch = runWatch({ silentFor: 5000, say: (line) => { said.push(line) }, giveUp })
    void watch.onTestRunStart?.([file('a.test.tsx'), file('b.test.tsx')])
    void watch.onTestModuleQueued?.(file('a.test.tsx'))
    void watch.onTestModuleEnd?.(file('a.test.tsx'))
    await vi.advanceTimersByTimeAsync(4000)
    void watch.onTestModuleQueued?.(file('b.test.tsx'))
    request('/answered.ts').emit('close')
    request('/never.ts')
    await page.setViewportSize({ width: 620, height: 820 })
    void page.setViewportSize({ width: 1400, height: 900 })
    await vi.advanceTimersByTimeAsync(4900)
    expect(said).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    const text = said.join('')
    expect(text).toContain('1 file(s) did not end')
    expect(text).toContain('b.test.tsx: being loaded')
    expect(text).toContain('/tester?file=b; the window was never set to 1400x900')
    expect(text).toContain('has not answered: /never.ts\n')
    expect(close).toHaveBeenCalledOnce()
    expect(giveUp).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(giveUp).toHaveBeenCalledOnce()
  })

  it('says nothing once the run has ended', async () => {
    const say = vi.fn()
    const watch = runWatch({ silentFor: 5000, say, giveUp: vi.fn() })
    void watch.onTestRunStart?.([file('a.test.tsx')])
    void watch.onTestModuleEnd?.(file('a.test.tsx'))
    void watch.onTestRunEnd?.([], [], 'passed')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(say).not.toHaveBeenCalled()
  })
})
