import { describe, expect, it } from 'vitest'
import { inQuiet, inWindow, localDate } from '../../../src/main/proactive/hours'

// 2026-12-14 is a Monday
const d = (day: number, h: number, m = 0): Date => new Date(2026, 11, day, h, m)
const work = { days: [1, 2, 3, 4, 5], start: '08:30', end: '17:00' }

describe('inWindow', () => {
  it('includes the start and excludes the end', () => {
    expect([d(14, 8, 29), d(14, 8, 30), d(14, 16, 59), d(14, 17)].map((t) => inWindow(work, t))).toEqual([false, true, true, false])
  })
  it('is false on a day off', () => {
    expect(inWindow(work, d(13, 10))).toBe(false)
  })
  it('a window crossing midnight belongs to its start day', () => {
    const night = { days: [5], start: '22:00', end: '02:00' } // Friday
    expect(inWindow(night, d(18, 23))).toBe(true) // Fri 23:00
    expect(inWindow(night, d(19, 1))).toBe(true) // Sat 01:00
    expect(inWindow(night, d(18, 1))).toBe(false) // Fri 01:00 belongs to Thursday's window
    expect(inWindow(night, d(19, 23))).toBe(false)
  })
})

describe('inQuiet', () => {
  it('ends at its end minute', () => {
    const q = { start: '21:00', end: '06:30' }
    expect(inQuiet(q, d(14, 6, 29))).toBe(true)
    expect(inQuiet(q, d(14, 6, 30))).toBe(false)
    expect(inQuiet(q, d(14, 21))).toBe(true)
  })
})

describe('localDate', () => {
  it('pads month and day', () => {
    expect(localDate(d(5, 10))).toBe('2026-12-05')
  })
})
