import { describe, expect, it } from 'vitest'
import { checkBackLabel, groupedCheckBackLabel, humanLabel, isNothingToDo, sessionLookLabel, signalsLabel } from '@shared/noteLabels'

const NOISE = /[0-9a-f]{8}-[0-9a-f]{4}|\d{10}\.\d{6}|memory:|\[/

describe('note labels', () => {
  it('a check-back shows what it is about, with no id or memory note', () => {
    const l = checkBackLabel('Morning nightly bug check (memory: topics/nightly-2026-12-16.md, task cde8a2e4-6d13-4c9f-a130-f007e3b7dd5f)')
    expect(l).toBe('Check-back: Morning nightly bug check')
    expect(NOISE.test(l)).toBe(false)
  })

  it('strips the bracketed prefix, hex ids and Slack timestamps', () => {
    expect(humanLabel('[Check-back cde8a2e4-6d13-4c9f-a130-f007e3b7dd5f] watch 1797505327.918946 at a0b0db90')).toBe('watch at')
  })

  it('groups check-backs into one label', () => {
    const l = groupedCheckBackLabel(['Morning nightly bug check (memory: x)', '#3332 watch', '#3334 watch', 'fourth'])
    expect(l).toBe('4 check-backs: Morning nightly bug check, #3332 watch, #3334 watch, …')
  })

  it('names the signal reach and the session without ids', () => {
    expect(signalsLabel('slack')).toBe('Checked signals (Slack)')
    expect(signalsLabel('inApp')).toBe('Checked signals (in app)')
    expect(sessionLookLabel('!1948 !1951 #3332 hotfix and #3334: Use this contex', 'finished a turn')).toBe('Looked at !1948 !1951 #3332 hotfix and #3334: Use this contex')
  })

  it('knows a nothing-to-do answer', () => {
    for (const a of ['Quiet.', 'Quiet', ' nothing new. ', 'Nothing to do.']) expect(isNothingToDo(a)).toBe(true)
    for (const a of ['Quiet. See https://x.y', 'Nothing new in #3332', 'I found a failing job', '']) expect(isNothingToDo(a)).toBe(false)
  })
})
