import { describe, expect, it } from 'vitest'
import type { Signal } from '@shared/domain/proactive'
import { latchSignals } from '../../../src/main/proactive/signalLatch'
import { parseMraSignals } from '../../../src/main/proactive/watchers/residents'

const stdout = (facts: Record<string, unknown> = {}): string =>
  JSON.stringify({ signals: [{ kind: 'conflict', iid: 7, project: 'g/p', branch: 'feat', facts }] })
const run = (seen: Record<string, string>, out: string): { fresh: Signal[]; next: Record<string, string> } =>
  latchSignals(seen, parseMraSignals(out, 1))

describe('signal latch', () => {
  it('the same output twice passes one signal, though each run mints new ids', () => {
    const first = run({}, stdout({ author: 'ann', mine: false }))
    expect(first.fresh).toHaveLength(1)
    expect(run(first.next, stdout({ author: 'ann', mine: false })).fresh).toEqual([])
  })

  it('a changed state passes again', () => {
    const first = run({}, stdout({ pipeline: 1 }))
    expect(run(first.next, stdout({ pipeline: 2 })).fresh).toHaveLength(1)
  })

  it('gone, then back, passes again', () => {
    const first = run({}, stdout())
    const gone = run(first.next, JSON.stringify({ signals: [] }))
    expect(gone.next).toEqual({})
    expect(run(gone.next, stdout()).fresh).toHaveLength(1)
  })
})
