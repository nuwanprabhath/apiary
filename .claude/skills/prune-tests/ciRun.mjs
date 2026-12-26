// The numbers of a finished `npm run test:ci` run, read from its logs: what `measure.mjs --runs` reports on.
import { spawnSync } from 'node:child_process'

/** A job of scripts/ci-tests.mjs and its layer; every other job is left out. */
const LAYER_OF = /^(unit|integration|component|e2e)(?: files)?(?: serial| \d+ of \d+)?$/
// `gh` writes the escape character as `^[`.
// eslint-disable-next-line no-control-regex
const COLOUR = /(?:\u001b|\^\[)\[[0-9;]*m/g

function gh(...args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${r.stderr.trim()}`)
  return r.stdout
}

const secondsOf = (step) => (Date.parse(step.completedAt) - Date.parse(step.startedAt)) / 1000
const count = (line, word) => Number(new RegExp(`(\\d+) ${word}`).exec(line)?.[1] ?? 0)
const newLayer = () => ({ machines: [], tests: 0, passed: 0, failed: 0, skipped: 0, files: [] })

/** One line of Vitest's default reporter (it names a test only from 300 ms up) or of Playwright's list. */
function readLine(line, layer, at) {
  const e2e = /^\s*[✓✘]\s+\d+ \[(\w+)\] › (\S+?):\d+:\d+ › (.*) \(([\d.]+)(ms|s|m)\)$/.exec(line)
  if (e2e !== null) {
    const [, project, path, name, n, unit] = e2e
    const seconds = Number(n) * { ms: 0.001, s: 1, m: 60 }[unit]
    let file = layer.files.find((f) => f.file === path)
    if (file === undefined) layer.files.push(file = { file: path, seconds: 0, tests: [] })
    file.seconds += seconds
    file.tests.push({ name: `${project} › ${name}`, seconds, status: line.includes('✘') ? 'failed' : 'passed' })
    return
  }
  const file = /^\s*[✓❯]\s.*?(tests\/\S+) \((\d+) tests?.*\)\s+(\d+)ms/.exec(line)
  if (file !== null) { layer.files.push(at.file = { file: file[1], seconds: Number(file[3]) / 1000, count: Number(file[2]), tests: [] }); return }
  const test = /^\s+[✓×] (.*?)\s+(\d+)ms$/.exec(line)
  if (test !== null) { at.file?.tests.push({ name: test[1], seconds: Number(test[2]) / 1000, status: line.includes('×') ? 'failed' : 'passed' }); return }
  if (/^\s+Tests\s/.test(line) || /^\s+\d+ (?:passed|failed|flaky|skipped)\b/.test(line)) {
    for (const word of ['passed', 'failed', 'skipped']) layer[word] += count(line, word)
    layer.passed += count(line, 'expected fail') + count(line, 'flaky')
  }
}

/** The layers a run measured, each `{ machines, tests, passed, failed, skipped, files }`; `machines`: the seconds each one ran tests. */
export function fromRun(id) {
  const { jobs, headSha, conclusion } = JSON.parse(gh('run', 'view', id, '--json', 'jobs,headSha,conclusion'))
  const layers = {}
  for (const job of jobs) {
    const name = LAYER_OF.exec(job.name)?.[1]
    const ran = job.steps.find((s) => s.name === 'Run')
    if (name === undefined || ran === undefined) continue
    const layer = layers[name] ??= newLayer()
    layer.machines.push(secondsOf(ran))
    const at = {}
    for (const raw of gh('api', `repos/{owner}/{repo}/actions/jobs/${String(job.databaseId)}/logs`).split('\n')) {
      readLine(raw.replace(COLOUR, '').replace(/^\uFEFF?\S+Z ?/, '').trimEnd(), layer, at)
    }
  }
  for (const layer of Object.values(layers)) layer.tests = layer.passed + layer.failed + layer.skipped
  return { layers, commit: headSha, conclusion }
}

const sum = (list) => list.reduce((a, b) => a + b, 0)
const mean = (list) => sum(list) / list.length

/** Several runs of one commit as one: counts from the first, every time the mean. */
export function meanOf(runs) {
  const [first] = runs
  return Object.fromEntries(Object.entries(first.layers).map(([name, layer]) => {
    const all = runs.map((r) => r.layers[name]).filter((l) => l !== undefined)
    const files = layer.files.map((f) => ({ ...f, seconds: mean(all.map((l) => l.files.find((o) => o.file === f.file)?.seconds ?? f.seconds)) }))
    const { machines: _machines, files: _files, ...counts } = layer
    return [name, {
      // The slowest machine is what a person waits for; all of them together is what the suite costs.
      seconds: mean(all.map((l) => Math.max(...l.machines))), machineSeconds: mean(all.map((l) => sum(l.machines))), machines: layer.machines.length,
      each: all.map((l) => Math.round(sum(l.machines))), ...counts, fileSeconds: sum(files.map((f) => f.seconds)), files,
    }]
  }))
}
