import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { onlyLackedRunner, retry, type Job } from '../../scripts/nightly-retry.mjs'

const passed: Job = { name: 'e2e (ubuntu-24.04)', conclusion: 'success', runner_id: 7, steps: [{}] }
const noMac: Job = { name: 'e2e (macos-26)', conclusion: 'cancelled', runner_id: 0, steps: [] }
const testsFailed: Job = { name: 'e2e (macos-26)', conclusion: 'failure', runner_id: 8, steps: [{}] }

/** A run whose jobs read as `reads` says, one entry per read. */
function runOf(...reads: Job[][]): Parameters<typeof retry>[0] & { log: string[] } {
  const log: string[] = []
  return {
    jobs: () => reads.shift() ?? [], rerun: () => { log.push('rerun') },
    sleep: (ms) => { log.push(ms >= 30 * 60_000 ? 'long wait' : 'short wait'); return Promise.resolve() },
    log,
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

  it('is run again once, after a long wait', async () => {
    const run = runOf([passed, noMac], [passed, noMac])
    expect(await retry(run)).toBe(true)
    expect(run.log).toEqual(['long wait', 'rerun'])
  })

  it('is left alone when somebody started it during the wait', async () => {
    const run = runOf([passed, noMac], [passed, { name: 'e2e (macos-26)', conclusion: null, runner_id: 0, steps: [] }])
    expect(await retry(run)).toBe(false)
    expect(run.log).toEqual(['long wait'])
  })

  it('is left alone at once when its tests really failed', async () => {
    const run = runOf([passed, testsFailed])
    expect(await retry(run)).toBe(false)
    expect(run.log).toEqual([])
  })
})

/** GitHub starts the workflow again when an attempt it started ends, so without a limit it would never stop. */
it('the retry workflow stops at a number of attempts', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../../.github/workflows/nightly-retry.yml'), 'utf8')
  expect(workflow).toMatch(/run_attempt < \d\b/)
})
