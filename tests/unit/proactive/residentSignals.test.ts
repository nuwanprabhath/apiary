import { describe, expect, it } from 'vitest'
import { parseMraSignals } from '../../../src/main/proactive/watchers/residents'

describe('MR desk signals', () => {
  it('maps each kind to a typed signal on the MR', () => {
    const out = parseMraSignals(JSON.stringify({ signals: [
      { kind: 'conflict', iid: 12, project: 'g/p', branch: 'feat/a', facts: {} },
      { kind: 'pipelineFailed', iid: 13, project: 'g/p', branch: 'feat/b', facts: { pipeline: 9 } },
    ] }), 1000)
    expect(out.map((s) => s.kind)).toEqual(['mrConflict', 'mrPipelineFailed'])
    expect(out[0]?.subject).toEqual({ type: 'mr', project: 'g/p', iid: 12 })
    expect(out[0]?.facts.branch).toBe('feat/a')
    expect(out[1]?.facts.pipeline).toBe(9)
  })
  const one = (over: Record<string, unknown>): string =>
    JSON.stringify({ signals: [{ kind: 'conflict', iid: 1, project: 'g/p', branch: 'b', facts: {}, ...over }] })

  it('drops an entry with a wrong-typed, unknown or oversized field', () => {
    for (const bad of [{ project: 3 }, { branch: null }, { kind: 'nope' }, { project: 'p'.repeat(201) }, { branch: 'b'.repeat(201) }]) {
      expect(parseMraSignals(one(bad), 1)).toEqual([])
    }
    expect(parseMraSignals(JSON.stringify({ signals: 'x' }), 1)).toEqual([])
    expect(parseMraSignals(JSON.stringify({ signals: {} }), 1)).toEqual([])
  })

  it('drops an entry whose iid is not a safe positive integer', () => {
    for (const iid of [0, -1, 1e300, 1.5, '3']) expect(parseMraSignals(one({ iid }), 1)).toEqual([])
  })

  it('keeps the plain facts, skips non-scalar ones and caps the keys at 20', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String(i)}`, i]))
    const out = parseMraSignals(one({ facts: { n: 1, ok: 'y', nested: { a: 1 }, ...many } }), 1)
    const facts = out[0]?.facts ?? {}
    expect(facts.n).toBe(1)
    expect(facts.ok).toBe('y')
    expect(facts).not.toHaveProperty('nested')
    expect(Object.keys(facts).length).toBeLessThanOrEqual(20)
  })

  it('drops the entry when a string fact is oversized', () => {
    expect(parseMraSignals(one({ facts: { big: 'x'.repeat(201) } }), 1)).toEqual([])
  })

  it('leaves the branch out of the facts when it is empty', () => {
    const out = parseMraSignals(one({ branch: '' }), 1)
    expect(out).toHaveLength(1)
    expect(out[0]?.facts).not.toHaveProperty('branch')
  })

  it('reads at most 50 entries', () => {
    const entries = Array.from({ length: 51 }, (_, i) => ({ kind: 'conflict', iid: i + 1, project: 'g/p', branch: 'b' }))
    expect(parseMraSignals(JSON.stringify({ signals: entries }), 1)).toHaveLength(50)
  })

  it('drops what it cannot read and survives garbage', () => {
    expect(parseMraSignals('not json', 1)).toEqual([])
    expect(parseMraSignals(JSON.stringify({ signals: [{ kind: 'conflict', iid: 'x' }] }), 1)).toEqual([])
  })
})
