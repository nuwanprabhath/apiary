import { describe, it, expect } from 'vitest'
import { agentTime, agentClock, localizeTimes } from '@shared/time'

// The expectation is computed in the same local zone the test runs in.
const local = (iso: string): Date => new Date(iso)

describe('agentTime', () => {
  it('gives local wall time, offset and weekday, never bare UTC', () => {
    const ms = Date.parse('2026-12-15T07:04:25.962Z')
    const at = local('2026-12-15T07:04:25.962Z')
    const text = agentTime(ms)
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2} (Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/)
    expect(text.slice(11, 16)).toBe(`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`)
    expect(text.slice(8, 10)).toBe(String(at.getDate()).padStart(2, '0'))
    expect(text).not.toContain('Z')
  })

  it('names the zone in the clock line', () => {
    expect(agentClock(Date.now())).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })
})

describe('localizeTimes', () => {
  it('rewrites GitLab timestamps anywhere in the JSON and leaves other strings alone', () => {
    const out = localizeTimes({ id: 3, status: 'failed', finished_at: '2026-12-15T07:04:25.962Z', jobs: [{ started_at: '2026-12-15T06:47:30Z', ref: 'dev/1.0.14' }], at: null }) as Record<string, unknown>
    expect(out.finished_at).toBe(agentTime(Date.parse('2026-12-15T07:04:25.962Z')))
    expect((out.jobs as Record<string, unknown>[])[0]).toEqual({ started_at: agentTime(Date.parse('2026-12-15T06:47:30Z')), ref: 'dev/1.0.14' })
    expect(out).toMatchObject({ id: 3, status: 'failed', at: null })
  })
})
