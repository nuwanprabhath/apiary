import { describe, expect, it } from 'vitest'
import type { Importance, Presence, Signal } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { BASE_IMPORTANCE, decide } from '../../../src/main/proactive/policy'

describe('BASE_IMPORTANCE', () => {
  it('rates a died session and a failed pipeline important, a stalled session minor', () => {
    expect(BASE_IMPORTANCE.sessionDied).toBe('important')
    expect(BASE_IMPORTANCE.pipelineFailed).toBe('important')
    expect(BASE_IMPORTANCE.sessionStalled).toBe('minor')
  })
})

const at = (h: number, m = 0): number => new Date(2026, 11, 14, h, m).getTime() // a Monday
const sig = (over: Partial<Signal> = {}): Signal => ({
  id: 's', kind: 'sessionQuestion', at: at(10), subject: { type: 'session', id: 'S' }, baseImportance: 'important', facts: {}, ...over,
})
const settings = { ...PROACTIVE_DEFAULTS, enabled: true }
const run = (presence: Presence, importance: Importance, now = at(10, 20), seenAt: number | null = null) =>
  decide({ signal: sig(), importance, presence, seenAt, firstSeenAt: at(10), settings, now })

describe('the reach ladder', () => {
  it('here on the same session: drop at every importance', () => {
    for (const i of ['minor', 'important', 'urgent'] as const) expect(run({ kind: 'here', sessionId: 'S' }, i).route).toBe('drop')
  })
  it('in Apiary, unseen for less than the wait: wait until the wait ends', () => {
    expect(run({ kind: 'inApiary', idleSeconds: 10 }, 'important', at(10, 5))).toMatchObject({ route: 'wait', recheckAt: at(10, 15) })
  })
  it('in Apiary, unseen past the wait: minor wakes with no reach, important and urgent in-app', () => {
    expect(run({ kind: 'inApiary', idleSeconds: 10 }, 'minor')).toMatchObject({ route: 'wake', reach: 'none' })
    expect(run({ kind: 'inApiary', idleSeconds: 10 }, 'important')).toMatchObject({ route: 'wake', reach: 'inApp' })
    expect(run({ kind: 'inApiary', idleSeconds: 10 }, 'urgent')).toMatchObject({ route: 'wake', reach: 'inApp' })
  })
  it('seen during the wait: drop', () => {
    expect(run({ kind: 'inApiary', idleSeconds: 10 }, 'important', at(10, 20), at(10, 3)).route).toBe('drop')
  })
  it('away in hours: minor no reach; important and urgent Slack', () => {
    const away: Presence = { kind: 'away', sinceMs: at(9), reason: 'idle' }
    expect(run(away, 'minor')).toMatchObject({ route: 'wake', reach: 'none' })
    expect(run(away, 'important')).toMatchObject({ route: 'wake', reach: 'slack' })
    expect(run(away, 'urgent')).toMatchObject({ route: 'wake', reach: 'slack' })
  })
  it('outside hours: minor held; important Slack except in quiet hours; urgent always Slack', () => {
    const out: Presence = { kind: 'outsideHours', reason: 'hours' }
    expect(run(out, 'minor', at(19))).toMatchObject({ route: 'wake', reach: 'none' })
    expect(run(out, 'important', at(19))).toMatchObject({ route: 'wake', reach: 'slack' })
    expect(run(out, 'important', at(22))).toMatchObject({ route: 'wake', reach: 'inApp' })
    expect(run(out, 'urgent', at(22))).toMatchObject({ route: 'wake', reach: 'slack' })
  })
  it('slackWhenAway urgent keeps important away signals in Apiary', () => {
    const d = decide({
      signal: sig(), importance: 'important', presence: { kind: 'away', sinceMs: at(9), reason: 'idle' }, seenAt: null,
      firstSeenAt: at(10), settings: { ...settings, slackWhenAway: 'urgent' }, now: at(10, 20),
    })
    expect(d).toMatchObject({ route: 'wake', reach: 'inApp' })
  })
  it('proactive mode off: drop everything', () => {
    const d = decide({
      signal: sig(), importance: 'urgent', presence: { kind: 'away', sinceMs: 0, reason: 'idle' }, seenAt: null,
      firstSeenAt: at(10), settings: PROACTIVE_DEFAULTS, now: at(10, 20),
    })
    expect(d.route).toBe('drop')
  })
})
