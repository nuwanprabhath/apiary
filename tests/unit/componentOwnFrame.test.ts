import { describe, expect, it } from 'vitest'
import type { Frame } from 'playwright'
import { untilNamedFrameIs } from '../component/commands'

describe('untilNamedFrameIs', () => {
  it('waits past the previous file\'s frame until the name finds the caller\'s', async () => {
    const previous = {} as Frame
    const own = {} as Frame
    let named = previous
    let detach = (): void => {}
    const page = {
      frame: () => named,
      waitForEvent: () => new Promise<Frame>((resolve) => { detach = () => { named = own; resolve(previous) } }),
    }
    let done = false
    const waiting = untilNamedFrameIs(page as never, own).then(() => { done = true })
    await Promise.resolve()
    expect(done).toBe(false)
    detach()
    await waiting
    expect(done).toBe(true)
  })
})
