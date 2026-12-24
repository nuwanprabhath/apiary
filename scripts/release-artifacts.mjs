#!/usr/bin/env node
// The installers a release publishes are the ones built on the tagged commit beside its checks: by CI,
// or for macOS by the maintainer's Mac (scripts/mac-local.mjs).
//
//   node scripts/release-artifacts.mjs find <commit-sha>     prints what holds them
//   node scripts/release-artifacts.mjs fetch <commit-sha> <dir>   downloads the ones that Mac built
//   node scripts/release-artifacts.mjs check <dir> <tag>     refuses files that are not that release
//
// Node's own modules only: release.yml runs this beside the signing key, with nothing installed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, openSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { didPart, gotMac, macJob } from './mac-share.mjs'

const MAC_RUNS = ['mac-a.yml', 'mac-b.yml']

/** The commit status under which the maintainer's Mac records that it built and passed a commit. */
export const LOCAL_CONTEXT = 'mac-local'
/** The record's text, from the sha256 of the `latest-mac.yml` it built, which names the installers by checksum. @param {string} feed */
export const recordText = (feed) => `built and passed on the maintainer's Mac; latest-mac.yml ${feed}`
const DRAFT_PREFIX = 'mac-build-'
/** The draft release the installers wait in. It is never published, so its tag is never made. @param {string} sha */
export const draftTag = (sha) => `${DRAFT_PREFIX}${sha}`

/**
 * The checksum of the feed the maintainer's Mac recorded, or null. Only the newest record counts, and
 * only one the repository's owner made: a workflow's token can write a status as well.
 * @param {{ context: string, state: string, description: string | null, creator: { login: string } | null }[]} statuses newest first, as GitHub lists them
 * @param {string} owner
 * @returns {string | null}
 */
export function recordedFeed(statuses, owner) {
  const newest = statuses.find((s) => s.context === LOCAL_CONTEXT)
  if (newest === undefined || newest.state !== 'success' || newest.creator?.login !== owner) return null
  const feed = /([0-9a-f]{64})$/.exec(newest.description ?? '')?.[1]
  return feed !== undefined && newest.description === recordText(feed) ? feed : null
}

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
 * `onMac` tells a check that failed from a Mac that never came, or was sent away.
 * @returns {{ state: 'passed', run: number } | { state: 'failed', runs: number[], onMac: boolean } | { state: 'waiting' }}
 */
export function macVerdict(runs) {
  const macs = runs.map((r) => ({ ...r, job: macJob(r.jobs) }))
  const bad = macs.find(({ job }) => gotMac(job) && job.status === 'completed' && job.conclusion !== 'success')
  if (bad !== undefined) return { state: 'failed', runs: [bad.id], onMac: bad.job?.conclusion !== 'cancelled' }
  if (macs.some(({ job }) => job?.status === 'in_progress')) return { state: 'waiting' }
  const built = macs.find(({ job }) => didPart(job, 'installers'))
  if (built !== undefined && macs.some(({ job }) => didPart(job, 'e2e'))) return { state: 'passed', run: built.id }
  const left = macs.filter((r) => r.status === 'completed' && !gotMac(r.job))
  if (left.length === 0 || macs.length < MAC_RUNS.length || macs.some((r) => r.status !== 'completed')) return { state: 'waiting' }
  return { state: 'failed', runs: left.map((r) => r.id), onMac: false }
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
/** @returns {string} owner/name */
export const repositoryName = () => process.env.GITHUB_REPOSITORY ?? execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' }).trim()

/** What the two Mac runs of `sha` on `branch` come to. @param {string} sha @param {string} branch @param {string} repository */
export function macState(sha, branch, repository = repositoryName()) {
  const runs = MAC_RUNS.flatMap((workflow) => {
    const { workflow_runs: found } = api(`repos/${repository}/actions/workflows/${workflow}/runs?head_sha=${sha}&branch=${encodeURIComponent(branch)}&event=push&per_page=1`)
    return found.filter((r) => isOurs(r, workflow, sha, repository))
  })
  return macVerdict(runs.map((r) => ({ id: r.id, status: r.status, jobs: api(`repos/${repository}/actions/runs/${String(r.id)}/jobs?filter=latest&per_page=100`).jobs })))
}

/** The feed the maintainer's Mac recorded for `sha`, or null. @param {string} sha @param {string} repository */
export const localRecord = (sha, repository) => recordedFeed(api(`repos/${repository}/commits/${sha}/statuses?per_page=100`), repository.split('/')[0])

/** Every draft of a Mac's build. @param {string} repository */
export const drafts = (repository) => api(`repos/${repository}/releases?per_page=30`).filter((r) => r.draft && r.tag_name.startsWith(DRAFT_PREFIX))

/** The draft holding what that Mac built, or null: only a token that can write sees drafts. @param {string} sha @param {string} repository @returns {{ id: number, assets: { id: number, name: string }[] } | null} */
export const findDraft = (sha, repository) => drafts(repository).find((r) => r.tag_name === draftTag(sha)) ?? null

/** Downloads the installers of the draft into `dir`, and refuses them unless their feed is `feed`, the recorded one. */
export function fetchDraft(sha, dir, repository, feed = localRecord(sha, repository)) {
  const draft = findDraft(sha, repository)
  if (feed === null || draft === null) throw new Error(`no Mac build of ${sha.slice(0, 8)} is recorded and held`)
  for (const asset of draft.assets) {
    const out = openSync(join(dir, basename(asset.name)), 'wx')
    execFileSync('gh', ['api', '-H', 'Accept: application/octet-stream', `repos/${repository}/releases/assets/${String(asset.id)}`], { stdio: ['ignore', out, 'inherit'] })
    closeSync(out)
  }
  const got = createHash('sha256').update(readFileSync(join(dir, 'latest-mac.yml'))).digest('hex')
  if (got !== feed) throw new Error('latest-mac.yml is not the one recorded when the checks passed')
}

/**
 * What a release of `sha` takes its installers from: the CI runs, both on one branch, with `macos`
 * null when the maintainer's Mac did the macOS half. Null while a check has not passed or the
 * installers have expired. A check that failed on a GitHub Mac refuses the commit whatever that Mac says.
 * @param {string} sha
 * @returns {{ linux: number, macos: number | null } | null}
 */
export function findRuns(sha) {
  const repository = repositoryName()
  const holds = (id, system) => hasInstallers(api(`repos/${repository}/actions/runs/${String(id)}/artifacts?per_page=100`).artifacts, system)
  const { workflow_runs: runs } = api(`repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&status=success&per_page=50`)
  for (const run of runs) {
    if (!isReleasable(run, sha, repository) || !holds(run.id, 'linux')) continue
    const mac = macState(sha, run.head_branch, repository)
    if (mac.state === 'passed' && holds(mac.run, 'macos')) return { linux: run.id, macos: mac.run }
    if (mac.state === 'failed' && mac.onMac) continue
    if (localRecord(sha, repository) !== null) return { linux: run.id, macos: null }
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
    console.log(`linux=${String(runs.linux)}\nmacos=${String(runs.macos ?? 'local')}`)
  } else if (command === 'fetch' && target && tag) {
    fetchDraft(target, tag, repositoryName())
    console.log('the installers are the ones recorded when the checks passed')
  } else if (command === 'check' && target && tag) {
    const found = problems(new Map(readdirSync(target).map((name) => [name, readFileSync(join(target, name))])), tag.replace(/^v/, ''))
    for (const line of found) console.error(`::error::${line}`)
    if (found.length > 0) process.exit(1)
    console.log(`the installers are ${tag}'s and match their feeds`)
  } else {
    console.error('usage: release-artifacts.mjs find <commit-sha> | fetch <commit-sha> <dir> | check <dir> <tag>')
    process.exit(2)
  }
}
