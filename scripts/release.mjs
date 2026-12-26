#!/usr/bin/env node
// One command for a release: push the commit to `release/<version>`, where CI runs every check and
// builds the installers at the same time; then move main and the tag to it together, which signs and
// publishes those installers. A candidate that fails leaves main, the tag and the version unused.
// `--dry-run` prints the plan only.
//
//   node scripts/release.mjs [--check] [--dry-run] [--candidate] [--ci-only] [--yes] [--allow-gap] [--allow-open]
//
// This Mac does the macOS half itself (scripts/mac-local.mjs), because GitHub can keep a job waiting
// hours for one. GitHub's Macs are asked as well, and the first to pass it all is used.
// `--ci-only` leaves it to GitHub: once the candidate is pushed this Mac can be turned off, and the
// same command later finds what passed and publishes it.
// `--candidate` stops once CI has passed: a later run finds that and only has to publish.
// `--check` lists what the release still has to fold in (open issues and pull requests, due quality
// skills) and fails while anything is listed; a release refuses in the same state unless
// `--allow-open` says the maintainer chose to leave those open.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { ciVerdict } from './release-ci-gate.mjs'
import { dueNow } from './quality-cadence.mjs'
import { releaseGapsNow } from './provider-compat.mjs'
import { deleteDrafts, heldHere } from './mac-local.mjs'
import { findRuns, macState } from './release-artifacts.mjs'

const EXPECTED_ASSETS = [/\.dmg$/, /\.zip$/, /^latest-mac\.yml$/, /\.AppImage$/, /\.deb$/, /^latest-linux\.yml$/, /^latest-mac\.yml\.sig$/, /^latest-linux\.yml\.sig$/]
const MAX_RERUNS = 2
/** A job waits about 15 minutes for a machine before GitHub gives up, so this is two hours of a shortage. */
const MAX_RERUNS_NO_MACHINE = 8

const compare = (a, b) => {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/**
 * Headings of a changelog, newest first.
 * @param {string} text
 * @returns {{ version: string, annotated: boolean }[]}
 */
export function changelogHeadings(text) {
  return [...text.matchAll(/^## \[(\d+\.\d+\.\d+)\](.*)$/gm)].map((m) => ({ version: m[1], annotated: /\(not released/.test(m[2]) }))
}

/**
 * Versions whose heading should read "(not released; shipped in X)": no release tag of their own,
 * not annotated yet, and a later version was released (X is the earliest such).
 * @param {string} changelog
 * @param {string[]} releasedTags
 * @returns {{ version: string, shippedIn: string }[]}
 */
export function versionsToAnnotate(changelog, releasedTags) {
  const released = releasedTags.map((t) => t.replace(/^v/, '')).sort(compare)
  const out = []
  for (const { version, annotated } of changelogHeadings(changelog)) {
    if (annotated || released.includes(version)) continue
    const shippedIn = released.find((r) => compare(r, version) > 0)
    if (shippedIn !== undefined) out.push({ version, shippedIn })
  }
  return out
}

/**
 * Tags (newest first) newer than the newest published release: a release that failed and nothing has
 * replaced yet. An older tag with no release was superseded by a later one that shipped, so it is history,
 * not a gap; counting those stopped every release on eleven of them.
 * @param {string[]} tags
 * @param {string[]} releaseTags
 * @returns {string[]}
 */
export function tagsWithoutRelease(tags, releaseTags) {
  const newestReleased = tags.findIndex((t) => releaseTags.includes(t))
  return newestReleased === -1 ? tags : tags.slice(0, newestReleased)
}

/**
 * A failed job's log that ends in a download error worth re-running for, not a real failure.
 * @param {string} log
 * @returns {boolean}
 */
export function isTransientDownloadFailure(log) {
  return /Response code 5\d\d/.test(log) || /(ETIMEDOUT|ECONNRESET)/.test(log)
}

/**
 * Which of the eight expected assets are missing from the release's asset names.
 * @param {string[]} names
 * @returns {string[]}
 */
export function missingAssets(names) {
  return EXPECTED_ASSETS.filter((re) => !names.some((n) => re.test(n))).map(String)
}

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()

/**
 * Pushes `refs` (all of them or none) with git's and the pre-push hook's output on screen, and says why it failed, or null.
 * Run through `sh`, the hook's report (lint, tests, the CI and nightly gates) was swallowed, and a
 * refused tag left only "failed to push some refs".
 * @param {string[]} refs
 * @param {(cmd: string, args: string[], opts: { stdio: 'inherit' }) => { status: number | null }} run
 * @returns {string | null}
 */
export function push(refs, run = spawnSync) {
  const { status } = run('git', ['push', '--atomic', 'origin', ...refs], { stdio: 'inherit' })
  return status === 0 ? null : `git push origin ${refs.join(' ')} failed (exit ${String(status)}); the pre-push hook's report is above`
}
const gh = (...args) => sh('gh', args)
const step = (n, text) => console.log(`[${n}] ${text}`)

const PLAN = [
  'refuse unless on main, clean tree, package.json version = newest changelog heading',
  'list tags without a release (stop unless --allow-gap)',
  'confirm (unless --yes), then push the commit to release/<version>',
  'wait for CI there, with this Mac doing the macOS half beside it (unless --ci-only): every check and both installers; re-run failed jobs that never reached a test: no machine, or a download error',
  'create the tag, and push it with main in one push',
  'watch the release run; re-run failed jobs that never reached a test: no machine, or a download error',
  'check the release is published with its eight assets, and delete the candidate branch',
]

/**
 * What a release still has to fold in: every open issue and pull request (a release fixes or answers
 * them, Dependabot's included), every quality skill that is due, and every released provider's live
 * check that is owed (scripts/provider-compat.mjs). One line each; empty when none.
 * @param {{ issues: { number: number, title: string }[], prs: { number: number, title: string }[], due: string[], compat?: string[] }} o
 * @returns {string[]}
 */
export function outstanding(o) {
  return [
    ...o.issues.map((i) => `issue #${String(i.number)} ${i.title}`),
    ...o.prs.map((p) => `pull request #${String(p.number)} ${p.title}`),
    ...o.due.map((d) => `quality skill due: ${d}`),
    ...(o.compat ?? []),
  ]
}

function outstandingNow() {
  const list = (kind) => JSON.parse(gh(kind, 'list', '--state', 'open', '--limit', '50', '--json', 'number,title'))
  return outstanding({ issues: list('issue'), prs: list('pr'), due: dueNow(), compat: releaseGapsNow() })
}

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(`${question} [y/N] `)
  rl.close()
  return /^y(es)?$/i.test(answer.trim())
}

function fail(message) {
  console.error(`release: ${message}`)
  process.exit(1)
}

const fiveSeconds = () => new Promise((resolve) => setTimeout(resolve, 5000))

/**
 * Waits for CI on `sha` to finish, and resolves with why it cannot release, or null once it passed.
 * GitHub lists the run a push started only some seconds later, so it first waits up to three minutes
 * for one to appear: looking once straight after the push finds none and stops the release.
 * @param {string} sha
 * @param {() => { databaseId: number, status: string, conclusion: string }[]} list
 * @param {(id: number) => void} watch
 * @param {() => Promise<void>} wait
 * @returns {Promise<string | null>}
 */
export async function waitForCi(sha, list, watch, wait = fiveSeconds) {
  for (;;) {
    await awaitRun(list, wait, 36)
    const runs = list()
    if (runs[0] !== undefined && runs[0].status !== 'completed') {
      watch(runs[0].databaseId)
      continue
    }
    return ciVerdict(runs, sha)
  }
}

/**
 * The first run `list` returns, asking again after `wait()` while it returns none: GitHub lists the
 * run a tag push starts some seconds after the push, so one look straight after it found nothing.
 * @template T
 * @param {() => T[]} list
 * @param {() => Promise<void>} wait
 * @param {number} tries
 * @returns {Promise<T | null>}
 */
export async function awaitRun(list, wait, tries) {
  for (let i = 0; i < tries; i++) {
    const first = list()[0]
    if (first !== undefined) return first
    if (i < tries - 1) await wait()
  }
  return null
}

/** Steps that download, install or package: a failure in any other (a test, a check) is never re-run. */
const FETCHES = /^(Set up job|Run (actions\/|\.\/\.github\/actions\/setup|npm ci|bash scripts\/apt-install\.sh|npx playwright install)|Playwright browser|Package$|Which part is this Mac's$|Whether the other Mac came$)/

/**
 * Whether a failed run is worth running again: none of its failed jobs got as far as a test or a
 * check, so a re-run hides nothing. A job with no steps never got a machine from GitHub; one stopped
 * in a step that fetches ran out of time there; one that failed there needs a download error in `log`.
 * A run someone cancelled is left alone.
 * @param {{ conclusion: string, jobs: { conclusion: string, steps: { name: string, conclusion: string }[] }[] }} run
 * @param {string} log
 * @returns {boolean}
 */
export function neverReachedTests(run, log) {
  if (run.conclusion !== 'failure') return false
  const bad = (x) => !['success', 'skipped', 'neutral'].includes(x.conclusion)
  const jobs = run.jobs.filter(bad)
  const stopped = jobs.flatMap((j) => j.steps).filter(bad)
  if (!stopped.every((s) => FETCHES.test(s.name))) return false
  // A job that ran and failed with every step fine failed for a reason not shown here.
  if (jobs.some((j) => j.steps.length > 0 && !j.steps.some(bad))) return false
  return jobs.length > 0 && (!stopped.some((s) => s.conclusion === 'failure') || isTransientDownloadFailure(log))
}

/**
 * How often a failed run may be re-run: longer when all that failed is jobs that never got a machine.
 * @param {{ conclusion: string, steps: unknown[] }[]} jobs
 * @returns {number}
 */
export function rerunLimit(jobs) {
  const failed = jobs.filter((j) => j.conclusion === 'failure' || j.conclusion === 'cancelled')
  return failed.every((j) => j.steps.length === 0) ? MAX_RERUNS_NO_MACHINE : MAX_RERUNS
}

/** Re-runs the failed jobs of a run that ended before any test (no machine, a download); false when it failed for real, or too often. */
async function rerunIfNothingTested(id, attempt) {
  const log = spawnSync('gh', ['run', 'view', id, '--log-failed'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? ''
  const run = JSON.parse(gh('run', 'view', id, '--json', 'conclusion,jobs'))
  const limit = rerunLimit(run.jobs)
  if (!neverReachedTests(run, log) || attempt >= limit) return false
  step('retry', `GitHub gave no machine or a download failed; re-running failed jobs (${attempt + 1} of ${limit})`)
  gh('run', 'rerun', id, '--failed')
  // Until GitHub has queued it, the run still reads as failed, which would spend the next attempt too.
  await awaitRun(() => [JSON.parse(gh('run', 'view', id, '--json', 'status'))].filter((r) => r.status !== 'completed'), fiveSeconds, 24)
  return true
}

const watchRun = (id) => spawnSync('gh', ['run', 'watch', String(id), '--exit-status'], { stdio: 'inherit' }).status

async function watchRelease(tag) {
  const listRuns = () => JSON.parse(gh('run', 'list', '--workflow', 'release.yml', '--branch', tag, '--limit', '1', '--json', 'databaseId'))
  for (let attempt = 0; ; attempt++) {
    const run = await awaitRun(listRuns, fiveSeconds, 36)
    if (run === null) fail(`no release run started for ${tag} within 3 minutes`)
    const id = String(run.databaseId)
    if (watchRun(id) === 0) return
    if (!(await rerunIfNothingTested(id, attempt))) fail(`the release run failed (gh run view ${id} --log-failed)`)
  }
}

/**
 * What to do about the macOS half, from where GitHub's Macs and this one are: `here` is null when this
 * Mac has no part in it, else whether it still works, passed or failed. A check that failed anywhere
 * stops the release; a GitHub Mac that never came is asked for again only when this one does nothing.
 * @param {{ state: 'passed' | 'failed' | 'waiting', onMac?: boolean }} github
 * @param {'working' | 'passed' | 'failed' | null} here
 * @returns {'done' | 'stop' | 'ask again' | 'wait'}
 */
export function macNext(github, here) {
  if (here === 'failed') return 'stop'
  if (github.state === 'failed' && github.onMac === true) return here === null ? 'ask again' : 'stop'
  if (github.state === 'passed' || here === 'passed') return 'done'
  return github.state === 'failed' && here === null ? 'ask again' : 'wait'
}

/** Starts the macOS half on this Mac, beside everything else; it ends with this program. @param {string} sha */
function startHere(sha) {
  const child = spawn(process.execPath, [new URL('./mac-local.mjs', import.meta.url).pathname, sha], { stdio: ['ignore', 'inherit', 'inherit'] })
  const here = { state: /** @type {'working' | 'passed' | 'failed'} */ ('working'), stop: () => { child.kill('SIGTERM') } }
  child.on('error', () => { here.state = 'failed' })
  child.on('exit', (code) => { here.state = code === 0 ? 'passed' : 'failed' })
  process.on('exit', here.stop)
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))
  return here
}

/** Ends GitHub's Mac runs that this Mac made needless. */
function cancelMacRuns(sha, branch) {
  for (const workflow of ['mac-a.yml', 'mac-b.yml']) {
    const runs = JSON.parse(gh('run', 'list', '--workflow', workflow, '--commit', sha, '--branch', branch, '--json', 'databaseId,status'))
    for (const r of runs) if (r.status !== 'completed') spawnSync('gh', ['run', 'cancel', String(r.databaseId)], { stdio: 'ignore' })
  }
}

/** Waits until the macOS half passed, on GitHub's Macs or here, and starts a GitHub run again that ended before any test. */
async function waitForMacs(sha, branch, here) {
  step('mac', here === null ? 'wait for the macOS half: one Mac is enough, a second makes it faster' : 'wait for the macOS half: this Mac, or GitHub\'s when one is done first')
  for (let attempt = 0; ;) {
    const mac = macState(sha, branch)
    const next = macNext(mac, here?.state ?? null)
    if (next === 'done') {
      if (mac.state === 'passed') here?.stop()
      else cancelMacRuns(sha, branch)
      return
    }
    if (next === 'stop') fail(here?.state === 'failed' ? 'the macOS checks failed on this Mac (the log is named above)' : `the macOS checks failed (gh run view ${String(mac.runs[0])} --log-failed)`)
    if (next === 'ask again') {
      for (const run of mac.runs) if (!(await rerunIfNothingTested(String(run), attempt))) fail(`the macOS checks failed (gh run view ${String(run)} --log-failed)`)
      attempt++
    }
    for (let i = 0; i < 4; i++) await fiveSeconds()
  }
}

async function passCandidate(sha, branch, ciOnly) {
  const passed = findRuns(sha)
  if (passed !== null && (passed.macos !== null || heldHere(sha))) return
  const refused = push([`${sha}:refs/heads/${branch}`])
  if (refused !== null) fail(refused)
  step(4, PLAN[3])
  const here = ciOnly || process.platform !== 'darwin' ? null : startHere(sha)
  if (here === null) console.log('release: this computer can be turned off now; the same command later publishes what passed.')
  const ciRuns = () => JSON.parse(gh('run', 'list', '--workflow', 'ci.yml', '--commit', sha, '--branch', branch, '--limit', '5', '--json', 'databaseId,status,conclusion'))
  for (let attempt = 0; ; attempt++) {
    const why = await waitForCi(sha, ciRuns, watchRun)
    if (why === null) break
    if (!(await rerunIfNothingTested(String(ciRuns()[0]?.databaseId), attempt))) fail(why)
  }
  await waitForMacs(sha, branch, here)
}

async function main() {
  const flags = new Set(process.argv.slice(2))
  if (flags.has('--check')) {
    const open = outstandingNow()
    if (open.length === 0) { console.log('release: nothing left to fold in.'); return }
    console.log(`release: fold these in, or tell the maintainer why they stay open:\n${open.map((l) => `- ${l}`).join('\n')}`)
    process.exit(1)
  }
  if (flags.has('--dry-run')) {
    PLAN.forEach((text, i) => console.log(`${i + 1}. ${text}`))
    console.log('dry run: nothing performed.')
    return
  }
  step(1, PLAN[0])
  if (sh('git', ['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') fail('not on main')
  if (sh('git', ['status', '--porcelain']) !== '') fail('the working tree is not clean')
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version
  const newest = changelogHeadings(readFileSync('CHANGELOG.md', 'utf8'))[0]?.version
  if (newest !== version) fail(`package.json is ${version} but the newest changelog heading is ${newest}`)
  const open = outstandingNow()
  if (open.length > 0 && !flags.has('--allow-open')) fail(`still to fold in: ${open.join('; ')}. Fix them, or pass --allow-open once the maintainer chose to leave them.`)
  const tag = `v${version}`

  step(2, PLAN[1])
  const tags = sh('git', ['tag', '--list', 'v*', '--sort=-v:refname']).split('\n').filter(Boolean)
  const releases = JSON.parse(gh('release', 'list', '--limit', '200', '--json', 'tagName')).map((r) => r.tagName)
  const gap = tagsWithoutRelease(tags, releases)
  if (gap.length > 0 && !flags.has('--allow-gap')) fail(`tags with no release: ${gap.join(', ')}. Fix them or pass --allow-gap.`)

  step(3, PLAN[2])
  const branch = `release/${version}`
  const sha = sh('git', ['rev-parse', 'HEAD'])
  const candidateOnly = flags.has('--candidate')
  if (!flags.has('--yes') && !(await confirm(candidateOnly ? `Push ${branch} and run CI on it?` : `Release ${tag}?`))) fail('cancelled')
  await passCandidate(sha, branch, flags.has('--ci-only'))
  if (candidateOnly) { console.log(`release: ${branch} passed; run this without --candidate to publish it.`); return }

  step(5, PLAN[4])
  // The commit CI passed, whatever was committed here while it ran.
  sh('git', ['tag', tag, sha])
  const refused = push([`${sha}:refs/heads/main`, tag])
  if (refused !== null) {
    sh('git', ['tag', '--delete', tag])
    fail(refused)
  }

  step(6, PLAN[5])
  await watchRelease(tag)

  step(7, PLAN[6])
  const info = JSON.parse(gh('release', 'view', tag, '--json', 'isDraft,assets'))
  if (info.isDraft) fail(`${tag} is still a draft`)
  const missing = missingAssets(info.assets.map((a) => a.name))
  if (missing.length > 0) fail(`${tag} is missing assets: ${missing.join(', ')}`)
  deleteDrafts()
  if (sh('git', ['ls-remote', '--heads', 'origin', branch]) !== '') push([`:refs/heads/${branch}`])
  console.log(`release: ${tag} is published with ${info.assets.length} assets.`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => fail(error instanceof Error ? error.message : String(error)))
}
