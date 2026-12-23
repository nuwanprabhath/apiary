import { describe, expect, it } from 'vitest'
import { onlyLackedRunner, retry, type Job } from '../../scripts/nightly-retry.mjs'

const passed: Job = { name: 'e2e (ubuntu-24.04)', conclusion: 'success', runner_id: 7, steps: [{}] }
const noMac: Job = { name: 'e2e (macos-26)', conclusion: 'cancelled', runner_id: 0, steps: [] }
const testsFailed: Job = { name: 'e2e (macos-26)', conclusion: 'failure', runner_id: 8, steps: [{}] }

/** A run whose jobs end as `attempts` says, one entry per attempt. */
function runOf(attempts: Job[][]): Parameters<typeof retry>[0] & { slept: number[]; reruns: () => number } {
  let at = 0
  const slept: number[] = []
  return {
    jobs: () => attempts[at] ?? [], rerun: () => { at += 1 }, finished: () => true,
    sleep: (ms) => { slept.push(ms); return Promise.resolve() },
    slept, reruns: () => at,
  }
}

describe('a nightly that GitHub had no machine for', () => {
  it('is told apart from one whose tests failed, or that a person stopped', () => {
    expect(onlyLackedRunner([passed, noMac])).toBe(true)
    expect(onlyLackedRunner([passed, testsFailed])).toBe(false)
    expect(onlyLackedRunner([testsFailed, noMac])).toBe(false)
    expect(onlyLackedRunner([passed, { ...testsFailed, conclusion: 'cancelled' }])).toBe(false)
    expect(onlyLackedRunner([passed])).toBe(false)
  })

  it('is run again after a wait, until a machine comes', async () => {
    const run = runOf([[passed, noMac], [passed, noMac], [passed, passed]])
    expect(await retry(run)).toEqual({ tries: 2, lacking: false })
    expect(run.slept[0]).toBeGreaterThanOrEqual(10 * 60_000)
  })

  it('is given up after three tries', async () => {
    const run = runOf(Array.from({ length: 9 }, () => [passed, noMac]))
    expect(await retry(run)).toEqual({ tries: 3, lacking: true })
    expect(run.reruns()).toBe(3)
  })

  it('is left alone once its tests really fail', async () => {
    expect(await retry(runOf([[passed, noMac], [passed, testsFailed]]))).toEqual({ tries: 1, lacking: false })
    expect(await retry(runOf([[passed, testsFailed]]))).toEqual({ tries: 0, lacking: false })
  })
})
