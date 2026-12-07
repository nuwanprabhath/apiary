import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The nightly clock run fakes the date with `faketime` on Ubuntu's libfaketime 0.9.10 (#59). */
const workflow = readFileSync(join(__dirname, '../../.github/workflows/nightly-clock.yml'), 'utf8')

describe('the nightly clock workflow', () => {
  it('fakes only the wall clock, so no Node process waits on a faked monotonic clock', () => {
    const calls = workflow.split('\n').filter((l) => /\bfaketime '/.test(l))
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toMatch(/FAKETIME_DONT_FAKE_MONOTONIC=1 faketime '/)
  })
})
