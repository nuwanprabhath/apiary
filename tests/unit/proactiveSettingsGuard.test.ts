import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isProactiveSettings, PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { createSettingsStore, DEFAULT_SETTINGS, mergeSettingsPayload, SETTINGS_VERSION } from '../../src/main/settings'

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

  const status = (statusCommands: unknown): ProactiveSettings => send({ ...PROACTIVE_DEFAULTS, statusCommands } as ProactiveSettings)
  const DISK = { name: 'disk', command: 'df -h' }

  it('status commands are saved when each one is valid, up to 20', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ name: `c${String(i)}`, command: 'x'.repeat(500) }))
    expect(status(twenty).statusCommands).toEqual(twenty)
    expect(status([...twenty, DISK]).statusCommands).toEqual([])
  })

  it.each([
    ['an upper-case name', [{ name: 'Disk', command: 'df' }]],
    ['a name starting with a dash', [{ name: '-disk', command: 'df' }]],
    ['a name over 40 characters', [{ name: 'd'.repeat(41), command: 'df' }]],
    ['two of one name', [DISK, DISK]],
    ['an empty command', [{ name: 'disk', command: ' ' }]],
    ['a command over 500 characters', [{ name: 'disk', command: 'x'.repeat(501) }]],
    ['a command of two lines', [{ name: 'disk', command: 'df\nrm x' }]],
    ['an unclosed quote', [{ name: 'disk', command: 'df "x' }]],
    ['a pipe', [{ name: 'disk', command: 'df | tail' }]],
    ['no command', [{ name: 'disk' }]],
    ['not a list', 'df'],
  ])('status commands with %s are refused', (_what, bad) => {
    expect(status(bad)).toEqual(PROACTIVE_DEFAULTS)
  })

  it('a valid change is kept', () => {
    expect(send({ ...PROACTIVE_DEFAULTS, shadow: false }).shadow).toBe(false)
  })
})

describe('proactive settings read from settings.json', () => {
  let dir = ''
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-proactive-load-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
  const load = (proactive: unknown): ProactiveSettings => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ schemaVersion: SETTINGS_VERSION, proactive }))
    return createSettingsStore(file).load().proactive
  }

  it('a lone enabled keeps it and fills every other field from the defaults, shadow on', () => {
    const p = load({ enabled: true })
    expect(isProactiveSettings(p)).toBe(true)
    expect(p).toEqual({ ...PROACTIVE_DEFAULTS, enabled: true })
  })

  it('a wrong enabled or shadow falls back to off and shadow on', () => {
    const p = load({ ...PROACTIVE_DEFAULTS, enabled: 'yes', shadow: 0 })
    expect(p.enabled).toBe(false)
    expect(p.shadow).toBe(true)
  })

  it('a malformed field falls back to its default and the valid ones stay', () => {
    const p = load({
      ...PROACTIVE_DEFAULTS, shadow: false, workHours: { days: [9], start: 'x', end: '17:00' }, groups: { nudgeSession: 'act', ciWrite: 'sometimes' },
      rules: [{ id: 'r' }], routines: 'none', reviewEveryMinutes: 5, offToday: 12,
    })
    expect(isProactiveSettings(p)).toBe(true)
    expect(p.shadow).toBe(false)
    expect(p.workHours).toEqual(PROACTIVE_DEFAULTS.workHours)
    expect(p.groups).toEqual({ ...PROACTIVE_DEFAULTS.groups, nudgeSession: 'act' })
    expect(p.rules).toEqual([])
    expect(p.routines).toEqual(PROACTIVE_DEFAULTS.routines)
    expect(p.reviewEveryMinutes).toBe(PROACTIVE_DEFAULTS.reviewEveryMinutes)
    expect(p.offToday).toBeNull()
  })

  it('a holiday range loads when valid and as null when from is after to, a date is not real, or it is over 366 days', () => {
    const ok = { from: '2026-12-18', to: '2027-01-04' }
    expect(load({ ...PROACTIVE_DEFAULTS, away: ok }).away).toEqual(ok)
    for (const bad of [
      { from: '2027-01-04', to: '2026-12-18' }, { from: '2026-02-30', to: '2026-03-04' },
      { from: '2026-01-01', to: '2027-01-03' }, { from: '2026-12-18' }, 'soon',
    ]) expect(load({ ...PROACTIVE_DEFAULTS, away: bad }).away).toBeNull()
    expect(load({ ...PROACTIVE_DEFAULTS, away: { from: '2026-01-01', to: '2027-01-02' } }).away).not.toBeNull()
    expect(send({ ...PROACTIVE_DEFAULTS, away: { from: '2027-01-04', to: '2026-12-18' } })).toEqual(PROACTIVE_DEFAULTS)
  })

  it('there are no status commands by default, and a malformed or repeated one is dropped while the rest stay', () => {
    expect(load({ enabled: true }).statusCommands).toEqual([])
    const disk = { name: 'disk', command: 'df -h' }, runners = { name: 'runners', command: '/opt/bin/runners.sh "all of them"' }
    const p = load({ ...PROACTIVE_DEFAULTS, shadow: false, statusCommands: [disk, { name: 'Bad Name', command: 'x' }, 7, { name: 'disk', command: 'other' }, { name: 'pipe', command: 'a | b' }, runners] })
    expect(p.statusCommands).toEqual([disk, runners])
    expect(p.shadow).toBe(false)
    expect(load({ ...PROACTIVE_DEFAULTS, statusCommands: 'df' }).statusCommands).toEqual([])
    expect(load({ ...PROACTIVE_DEFAULTS, statusCommands: Array.from({ length: 25 }, (_, i) => ({ name: `c${String(i)}`, command: 'x' })) }).statusCommands).toHaveLength(20)
  })

  it('not an object at all gives the defaults; a valid value loads unchanged', () => {
    expect(load('on')).toEqual(PROACTIVE_DEFAULTS)
    expect(load(null)).toEqual(PROACTIVE_DEFAULTS)
    const valid = { ...PROACTIVE_DEFAULTS, enabled: true, shadow: false, offToday: '2026-12-13' }
    expect(load(valid)).toEqual(valid)
  })
})
