import { describe, expect, it } from 'vitest'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { derivePresence, type PresenceProbe } from '../../../src/main/proactive/presence'

const at = (day: number, h: number, m = 0): Date => new Date(2026, 11, day, h, m) // 14 = Monday
const probe = (over: Partial<PresenceProbe> = {}): PresenceProbe => ({
  idleSeconds: 0, locked: false, asleep: false, asleepSince: null, focused: false, frontSessionId: null, lastInputAt: null, ...over,
})
const on = { ...PROACTIVE_DEFAULTS, awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, enabled: true } }

describe('derivePresence', () => {
  it('with away detection off, idle and lock are ignored', () => {
    expect(derivePresence(probe({ idleSeconds: 9999, locked: true }), PROACTIVE_DEFAULTS, at(14, 10)).kind).toBe('inApiary')
    expect(derivePresence(probe({ idleSeconds: 9999 }), PROACTIVE_DEFAULTS, at(14, 19)).kind).toBe('outsideHours')
  })
  it('idle for 30 minutes is away', () => {
    expect(derivePresence(probe({ idleSeconds: 1800 }), on, at(14, 10))).toMatchObject({ kind: 'away', reason: 'idle' })
    expect(derivePresence(probe({ idleSeconds: 1799 }), on, at(14, 10)).kind).toBe('inApiary')
  })
  it('lock counts as away only when set', () => {
    expect(derivePresence(probe({ locked: true }), on, at(14, 10))).toMatchObject({ kind: 'away', reason: 'locked' })
    const s = { ...on, awayDetection: { ...on.awayDetection, lockCountsAsAway: false } }
    expect(derivePresence(probe({ locked: true }), s, at(14, 10)).kind).toBe('inApiary')
  })
  it('asleep is away since it began', () => {
    expect(derivePresence(probe({ asleep: true, asleepSince: 5 }), on, at(14, 10))).toEqual({ kind: 'away', sinceMs: 5, reason: 'asleep' })
  })
  it('focused with recent input is here, on the front session', () => {
    const now = at(14, 10)
    const p = probe({ focused: true, frontSessionId: 'S', lastInputAt: now.getTime() - 119_000 })
    expect(derivePresence(p, on, now)).toEqual({ kind: 'here', sessionId: 'S' })
    expect(derivePresence({ ...p, lastInputAt: now.getTime() - 121_000 }, on, now).kind).toBe('inApiary')
  })
  it('today as the day off, a Saturday, and early morning', () => {
    expect(derivePresence(probe(), { ...on, offToday: '2026-12-14' }, at(14, 10))).toEqual({ kind: 'outsideHours', reason: 'offToday' })
    expect(derivePresence(probe(), on, at(19, 10))).toEqual({ kind: 'outsideHours', reason: 'dayOff' })
    expect(derivePresence(probe(), on, at(14, 7))).toEqual({ kind: 'outsideHours', reason: 'hours' })
  })
  it('a holiday is away on a Saturday at 03:00, and over the day after it ends is ordinary', () => {
    const s = { ...on, away: { from: '2026-12-18', to: '2026-12-20' } }
    expect(derivePresence(probe(), s, at(19, 3))).toMatchObject({ kind: 'away', reason: 'holiday' })
    expect(derivePresence(probe(), s, at(18, 10))).toMatchObject({ kind: 'away', reason: 'holiday' })
    expect(derivePresence(probe(), s, at(20, 23, 59))).toMatchObject({ kind: 'away', reason: 'holiday' })
    expect(derivePresence(probe(), s, at(21, 10)).kind).toBe('inApiary')
    expect(derivePresence(probe(), s, at(17, 10)).kind).toBe('inApiary')
  })
  it('offToday still wins inside a holiday', () => {
    const s = { ...on, offToday: '2026-12-19', away: { from: '2026-12-18', to: '2026-12-20' } }
    expect(derivePresence(probe(), s, at(19, 10))).toEqual({ kind: 'outsideHours', reason: 'offToday' })
  })
  it('a Friday night window keeps Saturday 01:00 in hours', () => {
    const s = { ...on, workHours: { days: [5], start: '22:00', end: '02:00' } }
    expect(derivePresence(probe(), s, at(19, 1)).kind).toBe('inApiary')
  })
})
