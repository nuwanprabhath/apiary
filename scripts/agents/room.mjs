#!/usr/bin/env node
/**
 * Whether this Mac has room for more parallel agents, or has too many. macOS only.
 *
 *   node scripts/agents/room.mjs                     measure for ten seconds and say
 *   node scripts/agents/room.mjs watch --agents 8    say nothing until the number should change, then exit
 *                              ... --full            nothing is waiting to start: only say when there are too many
 *   node scripts/agents/room.mjs wait                for an agent, before slow local work: returns once there is room
 *   node scripts/agents/room.mjs run -- npm run typecheck
 *                                                    for an agent: waits its turn, so that few heavy checks run at once
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const SAMPLE_MS = 15_000
const PER_MINUTE = 60_000 / SAMPLE_MS
/** Three minutes: tests and builds come in bursts, and one burst says nothing. */
const STEADY = 3 * PER_MINUTE
/** 13 agents running browser tests here restarted this kind of Mac twice. */
const MOST_AGENTS = 14
const LATEST = join(tmpdir(), 'apiary-agent-room.json')
/** A typecheck or a whole lint holds up to 0.9 GB: eight at once made this Mac swap with eight agents on it. */
const HEAVY_AT_ONCE = 2
/** Longer than any check takes: its holder hangs. */
const TURN_MS = 20 * 60_000

const mean = (of) => of.reduce((a, b) => a + b, 0) / of.length

/** What the readings say, oldest first. Too little memory counts sooner than a busy processor, which only slows things. */
export function verdict(samples, { agents, waitingChecks = 0 }) {
  const now = samples.at(-1)
  const minute = samples.slice(-PER_MINUTE)
  const steady = samples.slice(-STEADY)
  const free = mean(minute.map((s) => s.freeMemory))
  const cpu = mean(steady.map((s) => s.cpu))
  const swap = mean(minute.map((s) => s.swapOutMb)) * PER_MINUTE

  if (now.pressure >= 4 || now.freeMemory < 12) return { state: 'stop', by: 2, why: `memory is nearly gone (${now.freeMemory}% free)` }
  if (now.diskGb < 5) return { state: 'stop', by: 2, why: `the disk is nearly full (${now.diskGb} GB free)` }
  if (minute.length < PER_MINUTE) return { state: 'hold', by: 0, why: 'measuring' }
  if (minute.every((s) => s.pressure >= 2) || free < 25) return { state: 'fewer', by: 1, why: `memory is short (${Math.round(free)}% free)` }
  if (swap > 300 && free < 40) return { state: 'fewer', by: 1, why: `memory is being swapped out (${Math.round(swap)} MB a minute)` }
  if (now.diskGb < 10) return { state: 'fewer', by: 1, why: `the disk is filling (${now.diskGb} GB free)` }
  if (steady.length < STEADY) return { state: 'hold', by: 0, why: 'measuring' }
  if (cpu > 92) return { state: 'fewer', by: 1, why: `the processor has been ${Math.round(cpu)}% busy for three minutes` }

  const lowest = Math.min(...steady.map((s) => s.freeMemory))
  const busiest = Math.max(cpu, mean(minute.map((s) => s.cpu)))
  const by = Math.min(3, MOST_AGENTS - agents, Math.floor((lowest - 40) / 4), Math.floor((78 - busiest) / 8))
  if (by < 1 || swap > 100 || now.diskGb < 15) return { state: 'hold', by: 0, why: 'the machine is well used' }
  if (waitingChecks > 3) return { state: 'hold', by: 0, why: `${waitingChecks} checks wait on GitHub, so more agents would wait too` }
  return { state: 'more', by, why: `the processor is ${Math.round(busiest)}% busy and ${lowest}% of memory is free` }
}

const sysctl = (name) => Number(execFileSync('sysctl', ['-n', name], { encoding: 'utf8' }))
function processorTimes() {
  const all = cpus().map(({ times }) => ({ idle: times.idle, total: Object.values(times).reduce((a, b) => a + b, 0) }))
  return { idle: all.reduce((a, c) => a + c.idle, 0), total: all.reduce((a, c) => a + c.total, 0) }
}
function swappedOutMb() {
  const text = execFileSync('vm_stat', { encoding: 'utf8' })
  const page = Number(/page size of (\d+)/.exec(text)?.[1] ?? 16_384)
  return Number(/Swapouts:\s+(\d+)/.exec(text)?.[1] ?? 0) * page / 1024 ** 2
}
function freeDiskGb() {
  const { bavail, bsize } = statfsSync(tmpdir())
  return Math.round(bavail * bsize / 1024 ** 3)
}

async function measure(ms) {
  const [before, out] = [processorTimes(), swappedOutMb()]
  await sleep(ms)
  const after = processorTimes()
  return {
    cpu: 100 * (1 - (after.idle - before.idle) / (after.total - before.total)),
    freeMemory: sysctl('kern.memorystatus_level'),
    pressure: sysctl('kern.memorystatus_vm_pressure_level'),
    swapOutMb: swappedOutMb() - out,
    diskGb: freeDiskGb(),
  }
}

/** Runs that have not started on GitHub; 0 when it cannot be asked, which must not stop the watch. */
function waitingOnGitHub() {
  try {
    const list = execFileSync('gh', ['run', 'list', '--status', 'queued', '--limit', '30', '--json', 'headBranch'], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] })
    return JSON.parse(list).length
  } catch {
    return 0
  }
}

const describe = (s, waitingChecks) => `processor ${Math.round(s.cpu)}%, memory ${s.freeMemory}% free, disk ${s.diskGb} GB free, ${waitingChecks} checks waiting on GitHub`

function record(state, sample) {
  writeFileSync(`${LATEST}.new`, JSON.stringify({ at: Date.now(), state, sample }))
  renameSync(`${LATEST}.new`, LATEST)
}

async function watch(agents, full) {
  const samples = []
  let waitingChecks = 0
  for (let n = 0; ; n++) {
    if (n % (2 * PER_MINUTE) === 0) waitingChecks = waitingOnGitHub()
    samples.push(await measure(SAMPLE_MS))
    if (samples.length > STEADY) samples.shift()
    const said = verdict(samples, { agents, waitingChecks })
    const sample = samples.at(-1)
    record(said.state, sample)
    if (said.state === 'hold' || (said.state === 'more' && full)) continue
    const what = { more: `ROOM FOR ${said.by} MORE`, fewer: `RUN ${said.by} FEWER`, stop: `STOP ${said.by} NOW` }[said.state]
    process.stdout.write(`${what} (now ${agents}): ${said.why}. Last reading: ${describe(sample, waitingChecks)}\n`)
    return
  }
}

/** The watcher's latest word, or null when none is running. */
function latest() {
  try {
    const last = JSON.parse(readFileSync(LATEST, 'utf8'))
    return Date.now() - last.at < 4 * SAMPLE_MS ? last : null
  } catch {
    return null
  }
}

/** At most ten minutes: late work is better than work that never runs. */
async function wait() {
  const until = Date.now() + 600_000
  while (Date.now() < until) {
    const last = latest()
    const sample = last?.sample ?? await measure(5_000)
    const tight = last?.state === 'fewer' || last?.state === 'stop' || sample.cpu > 90 || sample.freeMemory < 30 || sample.pressure >= 2
    if (!tight) return
    await sleep(SAMPLE_MS)
  }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}

/** One of `most` turns in `dir` for `pid`, as its file; null while others hold them all. Two that take over the same dead holder's turn at one moment may both go: that costs memory, nothing else. */
export function takeTurn(dir, pid, most = HEAVY_AT_ONCE) {
  mkdirSync(dir, { recursive: true })
  for (let n = 0; n < most; n++) {
    const turn = join(dir, String(n))
    try {
      const over = !isAlive(Number(readFileSync(turn, 'utf8'))) || Date.now() - statSync(turn).mtimeMs > TURN_MS
      if (over) rmSync(turn, { force: true })
    } catch { /* Nobody holds it. */ }
    try {
      writeFileSync(turn, String(pid), { flag: 'wx' })
      // Its age is read against this process's clock, which may differ from the file system's.
      const taken = new Date()
      utimesSync(turn, taken, taken)
      return turn
    } catch { /* Taken. */ }
  }
  return null
}

/** Runs `command` when its turn comes, and ends as it ends. */
async function run([command, ...args]) {
  if (command === undefined) throw new Error('say what to run, after --')
  const dir = join(tmpdir(), 'apiary-agent-turns')
  let turn = takeTurn(dir, process.pid)
  while (turn === null) {
    await sleep(500)
    turn = takeTurn(dir, process.pid)
  }
  const child = spawn(command, args, { stdio: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal) })
  process.exitCode = await new Promise((resolve) => {
    child.on('error', (e) => { process.stderr.write(`${e.message}\n`); resolve(127) })
    child.on('exit', (code) => { resolve(code ?? 1) })
  })
  rmSync(turn, { force: true })
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agents: { type: 'string', default: '0' }, full: { type: 'boolean', default: false } } })
  if (positionals[0] === 'run') return run(positionals.slice(1))
  if (process.platform !== 'darwin') throw new Error('room.mjs reads macOS counters only')
  if (positionals[0] === 'watch') return watch(Number(values.agents), values.full)
  if (positionals[0] === 'wait') return wait()
  process.stdout.write(`${describe(await measure(10_000), waitingOnGitHub())}\n`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
