import { describe, expect, it } from 'vitest'
import type { ResidentConfig, ResidentStatus } from '@shared/domain/residents'
import { apiaryStatusText, type StatusReport } from '../../../src/main/residents/statusText'

const self = { name: 'Regent', kind: 'regent', enabled: true, state: 'idle', activity: null, digest: null, cycle: null, attention: null, setupNeeded: null } as unknown as ResidentStatus
const config = { schedule: { days: [1], start: '08:00', end: '17:00' } } as unknown as ResidentConfig
const report = (over: Partial<StatusReport>): string => apiaryStatusText({
  self, config, lookback: null, index: null, others: [], now: new Date(2026, 11, 19, 10), background: [], keptAwake: [], permissions: null, ...over,
})

describe('apiary_status and the holiday', () => {
  it('says it is away until the end day while in the range', () => {
    expect(report({ away: { from: '2026-12-18', to: '2027-01-04' } })).toContain('Away (holiday) until 4 Jan 2027.')
  })
  it('names a range still ahead', () => {
    expect(report({ away: { from: '2026-12-24', to: '2027-01-04' } })).toContain('Away from 24 Dec 2026 to 4 Jan 2027.')
  })
  it('says nothing with no range or a finished one', () => {
    expect(report({ away: null })).not.toContain('Away')
    expect(report({ away: { from: '2026-12-01', to: '2026-12-10' } })).not.toContain('Away')
  })
})
