import { describe, expect, it, vi } from 'vitest'
import { ShortLivedRuns } from '../../../src/main/providers/program/shortLivedRuns'

describe('closing with Apiary', () => {
  it('waits for a process whose command is still being worked out, and ends it', async () => {
    const runs = new ShortLivedRuns()
    const stop = vi.fn(() => Promise.resolve())
    let started: (process: { stop: () => Promise<void> }) => void = () => {}
    const answer = runs.use(() => new Promise<{ stop: () => Promise<void> }>((resolve) => { started = resolve }), () => Promise.resolve('answer'))
    const closed = runs.stop()
    started({ stop })
    await closed
    expect(stop).toHaveBeenCalled()
    await answer
    await expect(runs.use(() => ({ stop }), () => Promise.resolve('late'))).rejects.toThrow('closing')
  })
})
