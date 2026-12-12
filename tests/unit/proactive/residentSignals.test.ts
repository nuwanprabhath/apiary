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
  it('drops what it cannot read and survives garbage', () => {
    expect(parseMraSignals('not json', 1)).toEqual([])
    expect(parseMraSignals(JSON.stringify({ signals: [{ kind: 'conflict', iid: 'x' }] }), 1)).toEqual([])
  })
})
