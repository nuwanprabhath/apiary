import { describe, it, expect, vi, afterEach } from 'vitest'
import { REGENT_KIND, type ResidentConfig } from '@shared/domain/residents'
import { kindOf, newResident } from '../../../src/main/residents/kinds'
import { launchKey } from '../../../src/main/residents/residentCreate'
import { IDLE_STOP_MS, ResidentClock, lifecycleStep, type LifecycleView } from '../../../src/main/residents/residentLifecycle'

const NOW = new Date(2026, 11, 14, 12, 0)
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59' }
const NEVER = { days: [], start: '09:00', end: '17:00' }

function config(over: Partial<ResidentConfig> = {}): ResidentConfig {
  return { ...newResident(kindOf(REGENT_KIND), new Set()), enabled: true, schedule: ALWAYS, ...over }
}

function view(c: ResidentConfig, chat: Partial<LifecycleView['chat']> = {}, over: Partial<Omit<LifecycleView, 'chat' | 'config'>> = {}): LifecycleView {
  return { config: c, holds: [], launchedAs: launchKey(c), chat: { running: true, busy: false, lastActive: NOW.getTime(), ...chat }, ...over }
}

describe('lifecycleStep', () => {
  it('starts an enabled resident on duty whose claude is not running', () => {
    expect(lifecycleStep(view(config(), { running: false }), NOW)).toBe('start')
  })

  it('leaves a running, current, on-duty claude alone', () => {
    expect(lifecycleStep(view(config()), NOW)).toBe('none')
  })

  it('stops a running claude that was turned off, but never one that is busy', () => {
    const off = config({ enabled: false })
    expect(lifecycleStep(view(off), NOW)).toBe('stop')
    expect(lifecycleStep(view(off, { busy: true }), NOW)).toBe('none')
  })

  it('stops one launched with settings that changed since', () => {
    const c = config()
    expect(lifecycleStep(view(c, {}, { launchedAs: launchKey({ ...c, model: 'other' }) }), NOW)).toBe('stop')
  })

  it('off duty, stops an idle claude only once idle past the limit and with nothing holding it', () => {
    const c = config({ schedule: NEVER })
    const idle = NOW.getTime() - IDLE_STOP_MS
    expect(lifecycleStep(view(c, { lastActive: idle + 1 }), NOW)).toBe('none')
    expect(lifecycleStep(view(c, { lastActive: idle }), NOW)).toBe('stop')
    expect(lifecycleStep(view(c, { lastActive: idle }, { holds: [{ reason: 'slack' }] }), NOW)).toBe('none')
  })

  it('never starts one off duty or turned off', () => {
    expect(lifecycleStep(view(config({ schedule: NEVER }), { running: false }), NOW)).toBe('none')
    expect(lifecycleStep(view(config({ enabled: false }), { running: false }), NOW)).toBe('none')
  })
})

describe('ResidentClock', () => {
  afterEach(() => { vi.useRealTimers() })

  it('reconciles at the earliest due time, and a re-check at most five minutes on; stop cancels both', () => {
    vi.useFakeTimers({ now: NOW })
    const reconcile = vi.fn()
    const clock = new ResidentClock(reconcile)
    const cycling = { ...view(config()), nextCycleAt: NOW.getTime() + 60_000 }
    clock.arm([cycling], NOW)
    vi.advanceTimersByTime(59_999)
    expect(reconcile).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(reconcile).toHaveBeenCalledTimes(1)

    clock.startRecheck()
    vi.advanceTimersByTime(5 * 60_000)
    expect(reconcile).toHaveBeenCalledTimes(2)
    clock.arm([cycling], new Date(NOW.getTime() + 10 * 60_000))
    clock.stop()
    vi.advanceTimersByTime(60 * 60_000)
    expect(reconcile).toHaveBeenCalledTimes(2)
  })
})
