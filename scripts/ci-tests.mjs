// Chosen checks on GitHub's Linux machines: `npm run test:ci -- tests/unit/x.test.ts lint`. The
// commit goes to a throwaway `ci/**` branch, .github/workflows/selected-tests.yml runs what its
// message names, and the failures are printed here. How to use it: docs/testing.md.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { DONE_PARTS } from '../.claude/hooks/doneParts.mjs'

const npm = (script, ...args) => ['npm', 'run', script, ...(args.length > 0 ? ['--', ...args] : [])]
const e2e = (...args) => ['bash', 'scripts/with-display.sh', ...npm('test:e2e', '--no-deps', '--fail-on-flaky-tests', ...args)]
const shards = (name, count, job) => Array.from({ length: count }, (_, i) => ({ name: count === 1 ? name : `${name} ${i + 1} of ${count}`, ...job(count === 1 ? [] : [`--shard=${i + 1}/${count}`]) }))

/** `npm run lint` in parts: a machine for each slow one, and one for the rest. */
function lintJobs() {
  const parts = JSON.parse(readFileSync('package.json', 'utf8')).scripts.lint.split(' && ').map((c) => c.replace(/^npm run /, ''))
  const slow = parts.filter((p) => ['lint:js', 'lint:dead', 'lint:guards'].includes(p))
  const rest = parts.filter((p) => !slow.includes(p))
  return [...slow.map((p) => ({ name: p, needs: 'node', commands: [npm(p)] })), { name: 'lint, the rest', needs: 'node', commands: rest.map((p) => npm(p)) }]
}

/** The UI audit takes 7 minutes on one. */
const UI_MACHINES = 4

/** What a word runs. `needs` is what the machine gets first: `node`, a `browser`, or a `desktop` for Electron. */
const SUITES = {
  typecheck: () => [{ name: 'typecheck', needs: 'node', commands: [npm('typecheck')] }],
  lint: lintJobs,
  unit: () => [{ name: 'unit', needs: 'node', commands: [npm('test:unit')] }],
  integration: () => [{ name: 'integration', needs: 'node', commands: [npm('test:integration')] }],
  component: () => shards('component', 5, (shard) => ({ needs: 'browser', commands: [npm('test:component', ...shard)] })),
  e2e: () => [
    ...shards('e2e', 2, (shard) => ({ needs: 'desktop', commands: [e2e('--project=parallel', ...shard)] })),
    { name: 'e2e serial', needs: 'desktop', commands: [e2e('--project=serial')] },
  ],
  installers: () => [{ name: 'installers', needs: 'desktop', commands: [['bash', 'scripts/package-installers.sh', 'dist:linux'], ['bash', 'scripts/not-a-test-build.sh']] }],
  smoke: () => [{ name: 'e2e smoke', needs: 'desktop', commands: [e2e('--grep', '@smoke')] }],
  done: () => Object.entries(DONE_PARTS).flatMap(([part, needs]) => shards(`definition of done, ${part}`, part === 'ui' ? UI_MACHINES : 1, (shard) => (
    { needs, commands: [['node', '.claude/hooks/definition-of-done.mjs', `--parts=${part}`, ...shard]] }))),
  all: () => ['typecheck', 'lint', 'unit', 'integration', 'component', 'e2e'].flatMap((word) => SUITES[word]()),
}

/** Test folders by the suite that runs them. The others need a person, Docker or a real agent. */
const FOLDERS = { unit: 'unit', integration: 'integration', contract: 'integration', conformance: 'integration', component: 'component', e2e: 'e2e' }
const FILES_PER_MACHINE = 25
/** UI scenarios asked for by name are to be looked at, so their screenshots come back. */
const isScenario = (path) => path.replace(/\/$/, '').split('/')[2] === 'ui'

function hasSerial(path) {
  if (statSync(path).isFile()) return readFileSync(path, 'utf8').includes('@serial')
  return readdirSync(path, { recursive: true, encoding: 'utf8' }).some((f) => f.endsWith('.spec.ts') && readFileSync(join(path, f), 'utf8').includes('@serial'))
}

function componentJobs(name, files, more = {}) {
  return shards(name, Math.min(5, Math.ceil(files.length / FILES_PER_MACHINE)), (shard) => ({ needs: 'browser', ...more, commands: [npm('test:component', ...files, ...shard)] }))
}

function jobsForFiles(suite, files) {
  if (suite === 'component') return [...componentJobs('component files', files.filter((f) => !isScenario(f))), ...componentJobs('UI scenarios', files.filter(isScenario), { shots: true })]
  if (suite !== 'e2e') return [{ name: `${suite} files`, needs: 'node', commands: [npm(`test:${suite}`, ...files)] }]
  const serial = files.filter(hasSerial)
  return [
    { name: 'e2e files', needs: 'desktop', commands: [e2e('--project=parallel', '--pass-with-no-tests', ...files)] },
    ...(serial.length > 0 ? [{ name: 'e2e serial files', needs: 'desktop', commands: [e2e('--project=serial', ...serial)] }] : []),
  ]
}

/** The jobs for a list of suite words and test paths; throws, in words, on one it cannot run. */
export function planJobs(items) {
  const words = [...new Set(items)].filter((item) => Object.hasOwn(SUITES, item))
  const files = new Map()
  for (const item of new Set(items)) {
    if (words.includes(item)) continue
    const suite = /^tests\/[\w./@-]+$/.test(item) && !item.includes('..') ? FOLDERS[item.split('/')[1]] : undefined
    if (suite === undefined) throw new Error(`cannot run "${item}" on GitHub: name a test under tests/{${Object.keys(FOLDERS).join(',')}}, or one of ${Object.keys(SUITES).join(', ')}`)
    if (!existsSync(item)) throw new Error(`no such test: ${item}`)
    files.set(suite, [...(files.get(suite) ?? []), item])
  }
  const jobs = [...(words.includes('all') ? ['all', ...words.filter((w) => w === 'done')] : words).flatMap((word) => SUITES[word]()), ...[...files].flatMap(([suite, paths]) => jobsForFiles(suite, paths))]
  if (jobs.length === 0) throw new Error('nothing to run')
  return jobs
}

const MARK = 'Selected-Tests: '
/** What selected-tests.yml calls the screenshots of each machine. */
const SHOTS = 'ui-shots-'
export const messageFor = (selection) => `ci: run chosen checks\n\n${MARK}${JSON.stringify(selection)}\n`
export function selectionIn(message) {
  const line = message.split('\n').find((l) => l.startsWith(MARK))
  if (line === undefined) throw new Error('the commit names no checks: push it with `npm run test:ci`')
  return JSON.parse(line.slice(MARK.length))
}

/** What the failing step printed at its end, without times, colours, or the steps around it. */
export function logTail(log, lines = 60) {
  const clean = stripVTControlCharacters(log).split('\n').map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').trimEnd())
  const end = clean.findIndex((l) => l.startsWith('##[error]Process completed'))
  const upTo = clean.slice(0, end === -1 ? undefined : end)
  const step = upTo.findLastIndex((l) => l.startsWith('##[group]Run '))
  const start = step === -1 ? 0 : upTo.indexOf('##[endgroup]', step) + 1
  return upTo.slice(start).filter((l) => l !== '').slice(-lines).join('\n')
}

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options })
  if (r.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')}: ${(r.stderr ?? '').trim() || `exit ${String(r.status)}`}`)
  return (r.stdout ?? '').trim()
}
const git = (...args) => run('git', args)
const gh = (...args) => run('gh', args)
const wait = (ms) => new Promise((done) => { setTimeout(done, ms) })

/** A poll that fails once (a network blip) is tried again on the next round. */
async function finishedRun(branch, limitMs) {
  const until = Date.now() + limitMs
  let id = null
  while (Date.now() < until) {
    await wait(10_000)
    try {
      const [found] = JSON.parse(gh('run', 'list', '--branch', branch, '--json', 'databaseId,status,url', '--limit', '1'))
      if (found === undefined) continue
      if (id === null) console.log(`running: ${found.url}`)
      id = found.databaseId
      if (found.status === 'completed') return JSON.parse(gh('run', 'view', String(id), '--json', 'jobs,conclusion,url,databaseId'))
    } catch (e) {
      console.log(`GitHub did not answer, trying again: ${e.message.split('\n')[0]}`)
    }
  }
  throw new Error(`still not finished after ${String(limitMs / 60_000)} minutes${id === null ? ': GitHub started no run' : ''}`)
}

/** Brings the screenshots of the UI scenarios here, to be looked at. */
function fetchShots(result, dir) {
  try {
    gh('run', 'download', String(result.databaseId), '--pattern', `${SHOTS}*`, '--dir', dir)
    console.log(`screenshots: ${dir}`)
  } catch (e) {
    console.log(`no screenshots came back: ${e.message.split('\n')[0]}`)
  }
}

function report(result, shots) {
  const logs = mkdtempSync(join(tmpdir(), 'apiary-ci-'))
  for (const job of result.jobs.filter((j) => j.name !== 'plan' || j.conclusion !== 'success')) {
    const seconds = Math.round((Date.parse(job.completedAt) - Date.parse(job.startedAt)) / 1000)
    console.log(`${job.conclusion === 'success' ? 'ok  ' : 'FAIL'} ${job.name} (${String(seconds)} s)`)
    if (job.conclusion === 'success' || job.conclusion === 'skipped') continue
    const log = gh('api', `repos/{owner}/{repo}/actions/jobs/${String(job.databaseId)}/logs`)
    const file = join(logs, `${job.name.replace(/\W+/g, '-')}.log`)
    writeFileSync(file, log)
    console.log(`${logTail(log)}\nfull log: ${file}\n`)
  }
  if (shots) fetchShots(result, join(logs, 'shots'))
  return result.conclusion === 'success'
}

async function send(items) {
  const chosen = items.length > 0 ? items : ['done']
  const shots = planJobs(chosen).some((job) => job.shots === true)
  if (git('status', '--porcelain') !== '') throw new Error('commit your work first: GitHub runs what is committed')
  const base = git('merge-base', 'HEAD', process.env.APIARY_BASE_REF || 'origin/main')
  const commit = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', messageFor({ items: chosen, base }))
  const name = (git('branch', '--show-current') || 'detached').replace(/[^\w-]+/g, '-')
  const branch = `ci/${name}-${commit.slice(0, 10)}`
  git('push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`)
  console.log(`sent ${chosen.join(' ')} as ${branch}`)
  const remove = () => { spawnSync('git', ['push', '--quiet', 'origin', '--delete', branch]) }
  const stop = () => {
    const [found] = JSON.parse(spawnSync('gh', ['run', 'list', '--branch', branch, '--json', 'databaseId'], { encoding: 'utf8' }).stdout || '[]')
    if (found !== undefined) spawnSync('gh', ['run', 'cancel', String(found.databaseId)])
    remove()
    process.exit(130)
  }
  process.once('SIGINT', stop).once('SIGTERM', stop)
  try {
    return report(await finishedRun(branch, 45 * 60_000), shots)
  } finally {
    remove()
  }
}

/** On GitHub: hands the workflow its machines. */
function plan() {
  const { items, base } = selectionIn(git('log', '-1', '--format=%B'))
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('the commit names no base')
  const jobs = planJobs(items).map(({ commands, ...job }) => ({ ...job, commands: JSON.stringify(commands) }))
  appendFileSync(process.env.GITHUB_OUTPUT, `jobs=${JSON.stringify(jobs)}\nbase=${base}\n`)
}

/** On GitHub: runs one job's commands, all of them whatever fails, and never through a shell. */
function runJob() {
  const failed = JSON.parse(process.env.JOB_COMMANDS).filter(([command, ...args]) => spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] }).status !== 0)
  if (failed.length > 0) throw new Error(`failed: ${failed.map((c) => c.join(' ')).join('; ')}`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [first, ...rest] = process.argv.slice(2)
  try {
    if (first === '--plan') plan()
    else if (first === '--job') runJob()
    else if (!(await send(first === undefined ? [] : [first, ...rest]))) process.exitCode = 1
  } catch (e) {
    console.error(`test:ci: ${e.message}`)
    process.exitCode = 1
  }
}
