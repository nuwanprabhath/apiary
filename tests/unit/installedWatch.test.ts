import { describe, it, expect } from 'vitest'
import { InstalledWatch, INSTALLED_FIRST_CHECK_DELAY_MS } from '../../src/main/update/installedWatch'

/** A watch whose read is held open until `answer`, on timers the test fires. */
function held(): { watch: InstalledWatch; due: () => void; answer: () => Promise<void>; pending: () => number } {
  const queue = new Map<number, () => void>()
  let id = 0
  let resolve: (version: null) => void = () => {}
  const watch = new InstalledWatch({
    currentVersion: '1.0.0',
    read: () => new Promise<null>((done) => { resolve = done }),
    timers: {
      setTimeout: (fn, ms) => { expect(ms).toBeGreaterThanOrEqual(INSTALLED_FIRST_CHECK_DELAY_MS); queue.set(++id, fn); return id },
      clearTimeout: (handle) => { queue.delete(handle as number) },
      now: () => 0,
    },
    onChange: () => {},
  })
  return {
    watch,
    due: () => { for (const [key, fn] of [...queue]) { queue.delete(key); fn() } },
    answer: async () => { resolve(null); await new Promise((done) => setImmediate(done)) },
    pending: () => queue.size,
  }
}

describe('InstalledWatch', () => {
  it('leaves one timer when restarted during a read', async () => {
    const h = held()
    h.watch.start()
    h.due()
    h.watch.stop()
    h.watch.start()
    await h.answer()
    expect(h.pending()).toBe(1)
  })

  it('arms nothing after being stopped during a read', async () => {
    const h = held()
    h.watch.start()
    h.due()
    h.watch.stop()
    await h.answer()
    expect(h.pending()).toBe(0)
  })
})
