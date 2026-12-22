#!/usr/bin/env node
// The installers a release publishes are the ones CI built on the tagged commit.
//
//   node scripts/release-artifacts.mjs find <commit-sha>     prints the CI run holding them
//   node scripts/release-artifacts.mjs check <dir> <tag>     refuses files that are not that release
//
// Node's own modules only: release.yml runs this beside the signing key, with nothing installed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const INSTALLERS = ['installers-linux', 'installers-macos']

/**
 * Whether a workflow run is one a release may take its files from: ci.yml, started by a push to
 * `main` or a `release/` branch of this repository (never a pull request, whose run anyone can
 * start), on exactly this commit, with every job passed.
 * @param {{ path: string, event: string, head_sha: string, head_branch: string, status: string, conclusion: string | null, head_repository: { full_name: string } | null }} run
 * @param {string} sha
 * @param {string} repository
 * @returns {boolean}
 */
export function isReleasable(run, sha, repository) {
  return run.path === '.github/workflows/ci.yml' && run.event === 'push' && run.head_sha === sha
    && (run.head_branch === 'main' || run.head_branch.startsWith('release/'))
    && run.head_repository?.full_name === repository && run.status === 'completed' && run.conclusion === 'success'
}

/**
 * Whether a run still holds both systems' installers. The run on `main` that a candidate's run stood
 * in for passes with none.
 * @param {{ name: string, expired: boolean }[]} artifacts
 * @returns {boolean}
 */
export function hasInstallers(artifacts) {
  return INSTALLERS.every((name) => artifacts.some((a) => a.name === name && !a.expired))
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

/**
 * The newest CI run a release of `sha` can take its installers from, or null.
 * @param {string} sha
 * @returns {number | null}
 */
export function findRun(sha) {
  const repository = process.env.GITHUB_REPOSITORY ?? execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' }).trim()
  const { workflow_runs: runs } = api(`repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&status=success&per_page=50`)
  const run = runs.find((r) => isReleasable(r, sha, repository) && hasInstallers(api(`repos/${repository}/actions/runs/${String(r.id)}/artifacts?per_page=100`).artifacts))
  return run === undefined ? null : run.id
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, target, tag] = process.argv.slice(2)
  if (command === 'find' && target) {
    const run = findRun(target)
    if (run === null) {
      console.error(`no CI run passed on ${target.slice(0, 8)} and still holds its installers`)
      process.exit(1)
    }
    console.log(String(run))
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
