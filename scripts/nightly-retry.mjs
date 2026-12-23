#!/usr/bin/env node
// Runs a nightly again when all that went wrong is that GitHub had no machine for a job: such a job
// ends without a runner and without a step. A job that ran and failed is a finding and stays failed.
//
//   node scripts/nightly-retry.mjs <run id>
//
// Run by .github/workflows/nightly-retry.yml with `gh` and GH_TOKEN. It waits here, in one job, because
// a run started again with the workflow's own token does not start another workflow when it ends.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const TRIES = 3
const WAIT_MS = 20 * 60_000
const POLL_MS = 60_000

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
 * @param {{ jobs: () => Job[], rerun: () => void, finished: () => boolean, sleep: (ms: number) => Promise<void> }} run
 * @returns {Promise<{ tries: number, lacking: boolean }>}
 */
export async function retry(run) {
  let tries = 0
  while (tries < TRIES && onlyLackedRunner(run.jobs())) {
    await run.sleep(WAIT_MS)
    run.rerun()
    tries += 1
    do await run.sleep(POLL_MS)
    while (!run.finished())
  }
  return { tries, lacking: onlyLackedRunner(run.jobs()) }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const id = process.argv[2] ?? ''
  if (!/^\d+$/.test(id)) throw new Error('usage: nightly-retry.mjs <run id>')
  const gh = (/** @type {string[]} */ ...args) => execFileSync('gh', args, { encoding: 'utf8' })
  const repo = process.env.GITHUB_REPOSITORY ?? ''
  const { tries, lacking } = await retry({
    jobs: () => JSON.parse(gh('api', `repos/${repo}/actions/runs/${id}/jobs`)).jobs,
    rerun: () => { gh('run', 'rerun', id, '--failed', '--repo', repo) },
    finished: () => JSON.parse(gh('api', `repos/${repo}/actions/runs/${id}`)).status === 'completed',
    sleep: (ms) => new Promise((done) => { setTimeout(done, ms) }),
  })
  console.log(tries === 0 ? 'Every job had a machine: nothing to run again.' : `Ran it again ${tries} time(s); ${lacking ? 'there is still no machine' : 'every job had a machine'}.`)
}
