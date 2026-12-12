import { describe, expect, it, vi } from 'vitest'
import { Baselines, TTL_MS } from '../../../src/main/proactive/baselines'

const queue = Array.from({ length: 20 }, (_, i) => (i + 1) * 10)
const runs = [100, 200, 300]

describe('Baselines', () => {
  it('takes the p90 of queue times and the median of run times, in ms', async () => {
    const b = new Baselines(() => Promise.resolve([queue, runs]), () => 5)
    expect(b.get('p', 'j')).toBeNull()
    await b.warm('p', 'j')
    expect(b.get('p', 'j')).toEqual({ p90QueueMs: 180_000, medianRunMs: 200_000, at: 5 })
  })
  it('refetches a value older than 6 h, not a fresh one', async () => {
    let t = 0
    const load = vi.fn(() => Promise.resolve([queue, runs]))
    const b = new Baselines(load, () => t)
    await b.warm('p', 'j')
    t = TTL_MS - 1
    await b.warm('p', 'j')
    expect(load).toHaveBeenCalledTimes(1)
    t = TTL_MS
    await b.warm('p', 'j')
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('does not reload a job with no history on every poll, for 30 minutes', async () => {
    let t = 0
    const load = vi.fn(() => Promise.resolve([[], []]))
    const b = new Baselines(load, () => t)
    await b.warm('p', 'j')
    await b.warm('p', 'j')
    t = 30 * 60_000 - 1
    await b.warm('p', 'j')
    expect(load).toHaveBeenCalledTimes(1)
    t = 30 * 60_000
    await b.warm('p', 'j')
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('keeps no baseline for a job with no history', async () => {
    const b = new Baselines(() => Promise.resolve([[], []]), () => 0)
    await b.warm('p', 'j')
    expect(b.get('p', 'j')).toBeNull()
  })
})
