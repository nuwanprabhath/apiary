import { describe, expect, it } from 'vitest'
import { claim, isSpare, macJob, rest, type Job } from '../../scripts/mac-share.mjs'

const E2E = 'The e2e specs in parallel'
const waits: Job = { name: 'share / mac', status: 'queued', conclusion: null, started_at: '2026-12-22T23:22:30Z', steps: [] }
/** A Mac at work since `at`, with these steps begun (a value) or passed over. */
function works(at: string, steps: Record<string, 'success' | 'failure' | 'skipped' | 'running'> = {}): Job {
  return {
    name: 'share / mac', status: 'in_progress', conclusion: null, started_at: `2026-12-22T23:${at}Z`,
    steps: Object.entries(steps).map(([name, c]) => (c === 'running' ? { name, status: 'in_progress', conclusion: null } : { name, status: 'completed', conclusion: c })),
  }
}
const ended = (job: Job, conclusion = 'success'): Job => ({ ...job, status: 'completed', conclusion })

describe('two Macs share the macOS checks', () => {
  it('the first to start builds, whichever run it belongs to', () => {
    expect(claim(works('22:33'), waits, 'a')).toBe('installers')
    expect(claim(works('22:33'), waits, 'b')).toBe('installers')
    expect(claim(works('22:33'), null, 'b')).toBe('installers')
  })

  it('two that start together take one part each', () => {
    const [early, late] = [works('22:33'), works('22:35')]
    expect([claim(early, late, 'b'), claim(late, early, 'a')]).toEqual(['installers', 'e2e'])
    expect([claim(early, early, 'a'), claim(early, early, 'b')]).toEqual(['installers', 'e2e'])
  })

  it('the second takes the other specs, or nothing once the first went on to them', () => {
    const building = works('22:33', { Package: 'running' })
    expect(claim(works('28:00'), building, 'b')).toBe('e2e')
    const both = works('22:33', { Package: 'success', [E2E]: 'running' })
    expect(claim(works('30:00'), both, 'b')).toBe('none')
    expect(claim(works('40:00'), ended(both), 'b')).toBe('none')
  })

  it('one started again builds when the other did only the specs', () => {
    expect(claim(works('50:00'), ended(works('22:33', { Package: 'skipped', [E2E]: 'success' })), 'a')).toBe('installers')
  })

  it('a Mac done building goes on to the specs only when the other never came', () => {
    expect(rest(waits)).toBe('e2e')
    expect(rest(null)).toBe('e2e')
    expect(rest({ ...waits, status: 'completed', conclusion: 'cancelled' })).toBe('e2e')
    expect(rest(works('28:00', { Package: 'skipped' }))).toBe('none')
    expect(rest(works('28:00'))).toBe('none')
    expect(rest(works('22:33', { Package: 'running' }))).toBe('e2e')
  })

  it('cancels only a run whose Mac never came, once both parts passed', () => {
    const all = ended(works('22:33', { Package: 'success', [E2E]: 'success' }))
    expect(isSpare(all, waits)).toBe(true)
    expect(isSpare(all, works('30:00'))).toBe(false)
    expect(isSpare(ended(all, 'failure'), waits)).toBe(false)
    expect(isSpare(ended(works('22:33', { Package: 'success', [E2E]: 'skipped' })), waits)).toBe(false)
  })

  it('finds the job on the Mac by the name GitHub gives a called workflow', () => {
    expect(macJob([{ ...waits, name: 'share / gate' }, waits])).toBe(waits)
    expect(macJob([{ ...waits, name: 'share / spare' }])).toBeNull()
  })
})
