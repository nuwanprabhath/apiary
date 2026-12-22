#!/usr/bin/env node
// Two Macs share a release's macOS work, and either can do all of it.
//
//   node scripts/mac-share.mjs claim <a|b>   the part this Mac starts with
//   node scripts/mac-share.mjs rest <a|b>    after the installers part: `e2e` when no other Mac took it
//   node scripts/mac-share.mjs spare <a|b>   cancels the other run when its Mac never came and is not needed
//
// GitHub can keep one Mac waiting for hours, and cannot cancel one job of a run. So each Mac is a run
// of its own (mac-a.yml, mac-b.yml, both calling mac.yml), and what each did is read from its steps.
// Node's own modules only: `spare` runs beside a token that can write.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

/** The steps of mac.yml whose success is that part done. */
export const PART_STEPS = { installers: 'Package', e2e: 'The e2e specs in parallel' }
const MAC_JOB = /(^| \/ )mac$/

/**
 * @typedef {{ name: string, status: string, conclusion: string | null }} Step
 * @typedef {{ name: string, status: string, conclusion: string | null, started_at?: string | null, steps?: Step[] }} Job
 */

/** @param {Job[]} jobs @returns {Job | null} the job of a run that needs a Mac */
export const macJob = (jobs) => jobs.find((j) => MAC_JOB.test(j.name)) ?? null

/** @param {Job | null} job */
export const gotMac = (job) => job !== null && (job.status === 'in_progress' || (job.status === 'completed' && (job.steps ?? []).length > 0))

/** Whether the Mac took this part: its step is running, or ended other than by being passed over. @param {Job | null} job @param {'installers' | 'e2e'} part */
function took(job, part) {
  const step = job?.steps?.find((s) => s.name === PART_STEPS[part])
  return step !== undefined && (step.status === 'in_progress' || (step.status === 'completed' && step.conclusion !== 'skipped' && step.conclusion !== 'cancelled'))
}

/** @param {Job | null} job @param {'installers' | 'e2e'} part */
export const didPart = (job, part) => job?.conclusion === 'success' && took(job, part)

/**
 * The part a Mac that just started does. The first to start builds, since a release waits longest for
 * that; the second takes the other specs, or nothing when the first already went on to them.
 * @param {Job | null} mine
 * @param {Job | null} other
 * @param {'a' | 'b'} slot
 * @returns {'installers' | 'e2e' | 'none'}
 */
export function claim(mine, other, slot) {
  if (!gotMac(other)) return 'installers'
  if (took(other, 'e2e')) return took(other, 'installers') ? 'none' : 'installers'
  if (took(other, 'installers')) return 'e2e'
  const [m, o] = [Date.parse(mine?.started_at ?? ''), Date.parse(other?.started_at ?? '')]
  if (Number.isNaN(m) || Number.isNaN(o) || m === o) return slot === 'a' ? 'installers' : 'e2e'
  return m < o ? 'installers' : 'e2e'
}

/** Whether a Mac done with the installers goes on to the other specs. @param {Job | null} other @returns {'e2e' | 'none'} */
export function rest(other) {
  if (!gotMac(other) || (took(other, 'installers') && !took(other, 'e2e'))) return 'e2e'
  return 'none'
}

/** Whether the other run is left waiting for a Mac that has nothing to do. @param {Job | null} mine @param {Job | null} other */
export const isSpare = (mine, other) => didPart(mine, 'installers') && didPart(mine, 'e2e') && other?.status !== 'completed' && !gotMac(other)

const api = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8' })

/** The newest run of a slot for this commit and branch, with its jobs. */
function slotRun(slot) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_REF_NAME: branch } = process.env
  const { workflow_runs: runs } = JSON.parse(api(`repos/${repo}/actions/workflows/mac-${slot}.yml/runs?head_sha=${sha}&branch=${encodeURIComponent(branch ?? '')}&event=push&per_page=1`))
  const run = runs[0]
  if (run === undefined) return { id: null, job: null }
  return { id: run.id, job: macJob(JSON.parse(api(`repos/${repo}/actions/runs/${String(run.id)}/jobs?filter=latest&per_page=100`)).jobs) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, slot] = process.argv.slice(2)
  if (!['claim', 'rest', 'spare'].includes(command ?? '') || (slot !== 'a' && slot !== 'b')) {
    console.error('usage: mac-share.mjs claim|rest|spare a|b')
    process.exit(2)
  }
  const otherSlot = slot === 'a' ? 'b' : 'a'
  if (command === 'spare') {
    const other = slotRun(otherSlot)
    if (other.id !== null && isSpare(slotRun(slot).job, other.job)) {
      api('--method', 'POST', `repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${String(other.id)}/cancel`)
      console.log(`run ${String(other.id)} still waited for a Mac and has nothing to do: cancelled`)
    } else console.log('the other Mac came, or is still needed')
  } else {
    let part
    try {
      const other = slotRun(otherSlot).job
      part = command === 'rest' ? rest(other) : claim(slotRun(slot).job, other, slot)
    } catch (error) {
      // Doing a part twice costs minutes; leaving one out would stop the release.
      part = command === 'rest' || slot === 'b' ? 'e2e' : 'installers'
      console.log(`::warning::could not ask GitHub about the other Mac: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
    }
    console.log(`${command}: ${part}`)
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `part=${part}\n`)
  }
}
