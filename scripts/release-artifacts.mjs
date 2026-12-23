#!/usr/bin/env node
// The installers a release publishes are the ones CI built on the tagged commit.
//
//   node scripts/release-artifacts.mjs find <commit-sha>     prints the CI runs holding them
//   node scripts/release-artifacts.mjs check <dir> <tag>     refuses files that are not that release
//
// Node's own modules only: release.yml runs this beside the signing key, with nothing installed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { didPart, gotMac, macJob } from './mac-share.mjs'

const MAC_RUNS = ['mac-a.yml', 'mac-b.yml']

/** Whether a run is of `workflow`, started by a push of exactly this commit to `main` or a `release/` branch of this repository (never a pull request, whose run anyone can start). */
function isOurs(run, workflow, sha, repository) {
  return run.path === `.github/workflows/${workflow}` && run.event === 'push' && run.head_sha === sha
    && (run.head_branch === 'main' || run.head_branch.startsWith('release/'))
    && run.head_repository?.full_name === repository
}

/**
 * Whether a run of ci.yml is one a release may stand on: ours, with every job passed.
 * @param {{ path: string, event: string, head_sha: string, head_branch: string, status: string, conclusion: string | null, head_repository: { full_name: string } | null }} run
 * @param {string} sha
 * @param {string} repository
 * @returns {boolean}
 */
export function isReleasable(run, sha, repository) {
  return isOurs(run, 'ci.yml', sha, repository) && run.status === 'completed' && run.conclusion === 'success'
}

/**
 * Whether a run still holds a system's installers. The run on `main` that a candidate's run stood in
 * for passes with none.
 * @param {{ name: string, expired: boolean }[]} artifacts
 * @param {'linux' | 'macos'} system
 * @returns {boolean}
 */
export function hasInstallers(artifacts, system) {
  return artifacts.some((a) => a.name === `installers-${system}` && !a.expired)
}

/**
 * What a branch's two Mac runs come to: `passed` with the run holding the installers once both parts
 * passed, `failed` with the runs to look at (both, when neither Mac came), or `waiting`. A run whose Mac never came counts as nothing
 * done; one that failed on a Mac refuses the commit whatever the other did, and one still working is
 * waited for.
 * @param {{ id: number, status: string, jobs: import('./mac-share.mjs').Job[] }[]} runs
 * @returns {{ state: 'passed', run: number } | { state: 'failed', runs: number[] } | { state: 'waiting' }}
 */
export function macVerdict(runs) {
  const macs = runs.map((r) => ({ ...r, job: macJob(r.jobs) }))
  const bad = macs.find(({ job }) => gotMac(job) && job.status === 'completed' && job.conclusion !== 'success')
  if (bad !== undefined) return { state: 'failed', runs: [bad.id] }
  if (macs.some(({ job }) => job?.status === 'in_progress')) return { state: 'waiting' }
  const built = macs.find(({ job }) => didPart(job, 'installers'))
  if (built !== undefined && macs.some(({ job }) => didPart(job, 'e2e'))) return { state: 'passed', run: built.id }
  const left = macs.filter((r) => r.status === 'completed' && !gotMac(r.job))
  if (left.length === 0 || macs.length < MAC_RUNS.length || macs.some((r) => r.status !== 'completed')) return { state: 'waiting' }
  return { state: 'failed', runs: left.map((r) => r.id) }
}

/**
 * What is wrong with the downloaded files, one line each; empty when they are `version`'s installers
 * and each is byte for byte the file its update feed names.
 * @param {Map<string, Buffer>} files
 * @param {string} version
 * @returns {string[]}
 */
export function problems(files, version) {
  const out = []
  const named = new Set()
  for (const feed of ['latest-mac.yml', 'latest-linux.yml']) {
    const text = files.get(feed)?.toString('utf8')
    if (text === undefined) { out.push(`${feed} is missing`); continue }
    named.add(feed)
    const says = /^version: (.+)$/m.exec(text)?.[1]
    if (says !== version) out.push(`${feed} is for version ${String(says)}, not ${version}`)
    const entries = [...text.matchAll(/^ {2}- url: (.+)\n {4}sha512: (.+)$/gm)]
    if (entries.length === 0) out.push(`${feed} names no file`)
    for (const [, name, sha512] of entries) {
      named.add(name)
      const file = files.get(name)
      if (file === undefined) out.push(`${feed} names ${name}, which is missing`)
      else if (createHash('sha512').update(file).digest('base64') !== sha512) out.push(`${name} is not the file ${feed} names`)
    }
  }
  for (const kind of ['.dmg', '.zip', '.AppImage', '.deb']) if (![...files.keys()].some((f) => f.endsWith(kind))) out.push(`no ${kind}`)
  for (const name of files.keys()) if (!named.has(name)) out.push(`${name} is in no feed`)
  return out
}

const api = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8' }))
const repositoryName = () => process.env.GITHUB_REPOSITORY ?? execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' }).trim()

/** What the two Mac runs of `sha` on `branch` come to. @param {string} sha @param {string} branch @param {string} repository */
export function macState(sha, branch, repository = repositoryName()) {
  const runs = MAC_RUNS.flatMap((workflow) => {
    const { workflow_runs: found } = api(`repos/${repository}/actions/workflows/${workflow}/runs?head_sha=${sha}&branch=${encodeURIComponent(branch)}&event=push&per_page=1`)
    return found.filter((r) => isOurs(r, workflow, sha, repository))
  })
  return macVerdict(runs.map((r) => ({ id: r.id, status: r.status, jobs: api(`repos/${repository}/actions/runs/${String(r.id)}/jobs?filter=latest&per_page=100`).jobs })))
}

/**
 * The runs a release of `sha` takes its installers from, both on one branch, or null while a check has
 * not passed or the installers have expired.
 * @param {string} sha
 * @returns {{ linux: number, macos: number } | null}
 */
export function findRuns(sha) {
  const repository = repositoryName()
  const holds = (id, system) => hasInstallers(api(`repos/${repository}/actions/runs/${String(id)}/artifacts?per_page=100`).artifacts, system)
  const { workflow_runs: runs } = api(`repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&status=success&per_page=50`)
  for (const run of runs) {
    if (!isReleasable(run, sha, repository) || !holds(run.id, 'linux')) continue
    const mac = macState(sha, run.head_branch, repository)
    if (mac.state === 'passed' && holds(mac.run, 'macos')) return { linux: run.id, macos: mac.run }
  }
  return null
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, target, tag] = process.argv.slice(2)
  if (command === 'find' && target) {
    const runs = findRuns(target)
    if (runs === null) {
      console.error(`CI has not passed on ${target.slice(0, 8)} on Linux and macOS, or its installers have expired`)
      process.exit(1)
    }
    console.log(`linux=${String(runs.linux)}\nmacos=${String(runs.macos)}`)
  } else if (command === 'check' && target && tag) {
    const found = problems(new Map(readdirSync(target).map((name) => [name, readFileSync(join(target, name))])), tag.replace(/^v/, ''))
    for (const line of found) console.error(`::error::${line}`)
    if (found.length > 0) process.exit(1)
    console.log(`the installers are ${tag}'s and match their feeds`)
  } else {
    console.error('usage: release-artifacts.mjs find <commit-sha> | check <dir> <tag>')
    process.exit(2)
  }
}
