import { describe, expect, it } from 'vitest'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { DEFAULT_SETTINGS, mergeSettingsPayload } from '../../src/main/settings'

const send = (proactive: ProactiveSettings): ProactiveSettings =>
  mergeSettingsPayload(DEFAULT_SETTINGS, { proactive }, new Set()).proactive

describe('proactive settings arriving over IPC', () => {
  it('a time that is not HH:MM is refused and the saved value stays', () => {
    expect(send({ ...PROACTIVE_DEFAULTS, workHours: { ...PROACTIVE_DEFAULTS.workHours, start: '25:99' } })).toEqual(PROACTIVE_DEFAULTS)
  })

  it('away minutes outside 5 to 240 are refused', () => {
    expect(send({ ...PROACTIVE_DEFAULTS, awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, awayAfterMinutes: 3 } })).toEqual(PROACTIVE_DEFAULTS)
    expect(send({ ...PROACTIVE_DEFAULTS, awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, awayAfterMinutes: 241 } })).toEqual(PROACTIVE_DEFAULTS)
  })

  it('a routine with a bad time is refused', () => {
    const routines = PROACTIVE_DEFAULTS.routines.map((r, i) => (i === 0 ? { ...r, time: '8:3' } : r))
    expect(send({ ...PROACTIVE_DEFAULTS, routines })).toEqual(PROACTIVE_DEFAULTS)
  })

  it('a valid change is kept', () => {
    expect(send({ ...PROACTIVE_DEFAULTS, shadow: false }).shadow).toBe(false)
  })
})
