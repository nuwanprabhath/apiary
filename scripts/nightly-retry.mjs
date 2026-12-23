#!/usr/bin/env node
// Runs a nightly again when all that went wrong is that GitHub had no machine for a job: such a job
// ends without a runner and without a step. A job that ran and failed is a finding and stays failed.
//
//   node scripts/nightly-retry.mjs <run id>
//
// Run by .github/workflows/nightly-retry.yml with `gh` and GH_TOKEN. One start is one retry: when the
// attempt it starts ends, GitHub starts that workflow again, which also holds the limit on attempts.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/** GitHub has been short of Macs for hours at a time, so tries close together fail together. */
const WAIT_MS = 60 * 60_000

/**
 * @typedef {{ name: string, conclusion: string | null, runner_id?: number | null, steps?: unknown[] }} Job
 */

/** @param {Job} job */
const neverStarted = (job) => (job.conclusion === 'failure' || job.conclusion === 'cancelled') && !job.runner_id && (job.steps ?? []).length === 0

/** Whether the run failed only for want of a machine. @param {Job[]} jobs */
export function onlyLackedRunner(jobs) {
  const bad = jobs.filter((j) => j.conclusion !== 'success' && j.conclusion !== 'skipped')
  return bad.length > 0 && bad.every(neverStarted)
}

/**
 * Waits and runs it again if it only lacked a machine, both before and after the wait: somebody may have started it meanwhile.
 *
 * @param {{ jobs: () => Job[], rerun: () => void, sleep: (ms: number) => Promise<void> }} run
 * @returns {Promise<boolean>} whether it was run again
 */
export async function retry(run) {
  if (!onlyLackedRunner(run.jobs())) return false
  await run.sleep(WAIT_MS)
  if (!onlyLackedRunner(run.jobs())) return false
  run.rerun()
  return true
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const id = process.argv[2] ?? ''
  if (!/^\d+$/.test(id)) throw new Error('usage: nightly-retry.mjs <run id>')
  const gh = (/** @type {string[]} */ ...args) => execFileSync('gh', args, { encoding: 'utf8' })
  const repo = process.env.GITHUB_REPOSITORY ?? ''
  const again = await retry({
    jobs: () => JSON.parse(gh('api', `repos/${repo}/actions/runs/${id}/jobs`)).jobs,
    rerun: () => { gh('run', 'rerun', id, '--failed', '--repo', repo) },
    sleep: (ms) => new Promise((done) => { setTimeout(done, ms) }),
  })
  console.log(again ? 'There was no machine for it: running it again.' : 'Nothing to run again.')
}
