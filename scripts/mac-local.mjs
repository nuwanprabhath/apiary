#!/usr/bin/env node
// The macOS half of a release, done on this Mac: what mac.yml does, from a clean copy of the commit.
//
//   node scripts/mac-local.mjs <commit-sha>
//
// It builds the installers and, while it runs the macOS checks, puts them in a draft release, which
// only people who can write here see and which is never published. Once every check passed it records
// the commit as passed (a commit status, `mac-local`), with the checksum of the update feed that names
// the installers: scripts/release-artifacts.mjs takes nothing without that record. A check that failed
// deletes the draft. The signing key stays on GitHub.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, openSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { LOCAL_CONTEXT, draftTag, drafts, findDraft, localRecord, recordText, repositoryName } from './release-artifacts.mjs'

const SETUP = [
  ['Packages, installed afresh', 'npm ci'],
  ['Electron', 'npx --no install-electron'],
  ['Installers', 'bash scripts/package-installers.sh dist:mac:arm64'],
  ['Not a test build', 'bash scripts/not-a-test-build.sh'],
  ['Runs on every macOS it says', 'bash scripts/mac-minimum-system.sh'],
]
const SERIAL = 'Serial e2e specs'
/** What mac.yml runs, `@serial` first: those minutes use the clipboard and the focus. */
export const CHECKS = [
  [SERIAL, 'npx playwright test --config config/playwright/e2e.config.ts --no-deps --fail-on-flaky-tests --project=serial'],
  ['Resident programs', 'npm run lint:residents'],
  ['Unit and integration', 'npm test'],
  ['Parallel e2e specs', 'npx playwright test --config config/playwright/e2e.config.ts --no-deps --fail-on-flaky-tests --project=parallel --output=test-results-parallel'],
]

/**
 * The environment a step runs in: a CI runner's, without what the shell or the program that started the
 * release exports (Apiary, Claude Code, a git hook), which tests would read, and without its tokens.
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string>}
 */
export function cleanEnv(env) {
  const kept = {}
  for (const name of ['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG']) if (env[name] !== undefined) kept[name] = env[name]
  return { ...kept, SHELL: '/bin/bash', CI: '1', LANG: kept.LANG ?? 'en_US.UTF-8' }
}

const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...options }).trim()

/** Runs one step in a process group of its own, so that stopping it stops everything it started. */
function runStep(command, cwd, log) {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-c', command], { cwd, env: cleanEnv(process.env), stdio: ['ignore', log, log], detached: true })
    current = child
    child.on('error', () => { resolve(1) })
    child.on('exit', (code) => { current = null; resolve(code ?? 1) })
  })
}
/** @type {import('node:child_process').ChildProcess | null} */
let current = null

function stopCurrent() {
  if (current?.pid === undefined) return
  try { process.kill(-current.pid, 'SIGTERM') } catch { /* it has just ended */ }
}

/** Puts the installers in a draft release, in place of any an earlier try left. */
export async function uploadDraft(sha, dir, repository = repositoryName()) {
  deleteDrafts(repository)
  const files = readdirSync(dir).filter((f) => /\.(dmg|zip)$/.test(f) || f === 'latest-mac.yml').map((f) => join(dir, f))
  await promisify(execFile)('gh', ['release', 'create', draftTag(sha), ...files, '--repo', repository, '--draft', '--latest=false', '--target', sha,
    '--title', `Mac build of ${sha.slice(0, 8)} (not a release)`, '--notes', 'Installers on their way to a release. Never publish this; npm run release deletes it.'])
}

/** Records that this Mac built and passed `sha`, naming the feed its installers are checked against. */
function record(sha, dir, repository) {
  const feed = createHash('sha256').update(readFileSync(join(dir, 'latest-mac.yml'))).digest('hex')
  run('gh', ['api', '-X', 'POST', `repos/${repository}/statuses/${sha}`, '-f', 'state=success', '-f', `context=${LOCAL_CONTEXT}`, '-f', `description=${recordText(feed)}`])
}

/** Deletes every draft a release or an earlier try left: one release is made at a time. */
export function deleteDrafts(repository = repositoryName()) {
  for (const draft of drafts(repository)) run('gh', ['api', '-X', 'DELETE', `repos/${repository}/releases/${String(draft.id)}`])
}

/** Whether this Mac has passed `sha` and its installers are still there to publish. @param {string} sha */
export function heldHere(sha, repository = repositoryName()) {
  return localRecord(sha, repository) !== null && findDraft(sha, repository) !== null
}

async function main(sha) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('the installers are for Apple silicon: this needs such a Mac')
  const root = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']).replace(/\/\.git$/, '')
  const repository = repositoryName()
  const copy = join(root, '.worktrees', `mac-build-${sha.slice(0, 8)}`)
  const logs = join(root, '.agent-reports', 'mac-local', sha.slice(0, 8))
  // This one's copy, and any a failed try kept to be looked at.
  const discard = () => {
    const copies = run('git', ['worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith(`worktree ${join(root, '.worktrees', 'mac-build-')}`))
    for (const line of copies) run('git', ['worktree', 'remove', '--force', line.slice('worktree '.length)], { stdio: 'pipe' })
  }
  let uploading = null
  const stop = () => {
    stopCurrent()
    discard()
    try { if (uploading !== null) deleteDrafts(repository) } catch { /* the next try, or the release, deletes it */ }
    process.exit(130)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop)
  // A release that was killed cannot say so; its work must not go on without it.
  const parent = process.ppid
  setInterval(() => { if (process.ppid !== parent) stop() }, 2000).unref()
  spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })

  mkdirSync(logs, { recursive: true })
  discard()
  run('git', ['worktree', 'add', '--detach', copy, sha], { stdio: 'pipe' })
  const failed = []
  for (const [name, command] of [...SETUP, ...CHECKS]) {
    if (name === CHECKS[0]?.[0]) uploading = uploadDraft(sha, join(copy, 'release'), repository).then(() => null, (error) => error)
    const started = Date.now()
    if (name === SERIAL) console.log('this Mac: the next minute or two of tests use the clipboard and the keyboard focus: best leave the Mac alone')
    const file = join(logs, `${name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.log`)
    const code = await runStep(command, copy, openSync(file, 'w'))
    console.log(`this Mac: ${name}: ${code === 0 ? 'passed' : `FAILED (${file})`} in ${String(Math.round((Date.now() - started) / 1000))} s`)
    if (code === 0) continue
    failed.push(name)
    // Without installers there is nothing to test; after that, one run shows everything that is wrong.
    if (SETUP.some(([n]) => n === name)) break
  }
  const notUploaded = await uploading
  if (failed.length > 0) {
    if (uploading !== null) deleteDrafts(repository)
    console.log(`this Mac: failed: ${failed.join(', ')}. The copy is kept in ${copy}`)
    process.exit(1)
  }
  if (notUploaded !== null) throw notUploaded
  record(sha, join(copy, 'release'), repository)
  console.log('this Mac: installers uploaded, and the commit recorded as passed')
  discard()
  process.exit(0)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sha = process.argv[2] ?? ''
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    console.error('usage: mac-local.mjs <full commit sha>')
    process.exit(2)
  }
  main(sha).catch((error) => { stopCurrent(); console.error(`this Mac: ${error instanceof Error ? error.message : String(error)}`); process.exit(1) })
}
