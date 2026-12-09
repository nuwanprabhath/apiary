import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { isOnDuty } from '@shared/residentSchedule'

// mra and tka each carry a copy of the duty window, `in_active_hours`, for when they run on their
// own; Apiary's is `isOnDuty`. The copies had drifted: neither handled a window past midnight.
// Python counts days from Monday (0), JavaScript from Sunday (0).

const WINDOWS = [
  { days: [0, 1, 2, 3, 4], start: '09:00', end: '18:00' },
  { days: [4], start: '22:00', end: '02:00' },
  { days: [5, 6], start: '20:30', end: '20:30' },
  { days: [], start: '09:00', end: '17:00' },
]
// Monday 2026-12-07 through Sunday, every 30 minutes.
const MOMENTS = Array.from({ length: 7 * 48 }, (_, i) => new Date(2026, 11, 7, 0, i * 30))

const PROGRAMS = [
  { name: 'mra', dir: 'resources/residents/mra', call: 'from mra.logic import in_active_hours as f\nanswer = lambda a, n: f(a, n)' },
  { name: 'tka', dir: 'resources/residents/tka', call: 'from tka.due import in_active_hours as f\nanswer = lambda a, n: f(n, a)' },
]

function pythonAnswers(program: (typeof PROGRAMS)[number]): boolean[][] {
  const script = [
    'import json, sys',
    'from datetime import datetime',
    program.call,
    'cases = json.load(sys.stdin)',
    'print(json.dumps([[answer(w, datetime(*m)) for m in cases["moments"]] for w in cases["windows"]]))',
  ].join('\n')
  const input = JSON.stringify({
    windows: WINDOWS.map((w) => ({ ...w, days: w.days.map((d) => (d + 6) % 7) })),
    moments: MOMENTS.map((m) => [m.getFullYear(), m.getMonth() + 1, m.getDate(), m.getHours(), m.getMinutes()]),
  })
  const r = spawnSync('python3', ['-c', script], { cwd: resolve(program.dir), input, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`python3 failed: ${r.stderr}`)
  return JSON.parse(r.stdout) as boolean[][]
}

describe('a resident program agrees with isOnDuty on when it is on duty', () => {
  it.each(PROGRAMS)('$name', (program) => {
    const theirs = pythonAnswers(program)
    const disagree = WINDOWS.flatMap((w, wi) => MOMENTS.flatMap((m, mi) =>
      theirs[wi]?.[mi] === isOnDuty(w, m) ? [] : [`${w.start}–${w.end} on ${JSON.stringify(w.days)} at ${m.toString().slice(0, 21)}`]))
    expect(disagree).toEqual([])
  })
})
