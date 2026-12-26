#!/usr/bin/env node
// The timers a Node test waits out: each `setTimeout` of 250 ms or more that fired, in the app or in a stand-in, with
// where it was set, the longest total first. A wait of the app's own that no assertion is about can be cut
// (`tests/fixtures/sooner.ts`, `looksOften.ts`). One nothing awaited (a save put off) is listed too: read the code.
//
//   node .claude/skills/prune-tests/waits.mjs <unit or integration test files…>
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LOG = process.env.PRUNE_WAITS_LOG

/** In every process of the run, by `--import`. */
function record() {
  const real = globalThis.setTimeout
  globalThis.setTimeout = Object.assign((run, ms, ...rest) => {
    if (!(ms >= 250)) return real(run, ms, ...rest)
    const at = (new Error().stack ?? '').split('\n').slice(2).filter((l) => !/node:|node_modules|<anonymous>/.test(l)).slice(0, 3)
      .map((l) => l.trim().replace(/^at /, '').replace(`${process.env.PRUNE_WAITS_ROOT}/`, '').replace(/^file:\/\//, '')).join(' < ')
    return real((...args) => { appendFileSync(LOG, `${JSON.stringify({ ms, at })}\n`); run(...args) }, ms, ...rest)
  }, real)
}

function main(files) {
  if (files.length === 0) { console.error('usage: waits.mjs <unit or integration test files…>'); process.exit(2) }
  const log = join(mkdtempSync(join(tmpdir(), 'apiary-waits-')), 'waits.jsonl')
  const { status } = spawnSync('npx', ['vitest', 'run', '--config', 'config/vitest/unit.config.ts', ...files], {
    stdio: 'inherit', env: { ...process.env, PRUNE_WAITS_LOG: log, PRUNE_WAITS_ROOT: process.cwd(), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${import.meta.filename}` },
  })
  const seen = new Map()
  for (const line of existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []) {
    const { ms, at } = JSON.parse(line)
    const key = `${String(ms)} ms  ${at || 'no code of ours on the stack'}`
    seen.set(key, { ms, times: (seen.get(key)?.times ?? 0) + 1 })
  }
  for (const [key, { ms, times }] of [...seen].sort((a, b) => b[1].ms * b[1].times - a[1].ms * a[1].times).slice(0, 25)) {
    console.log(`${(ms * times / 1000).toFixed(1).padStart(6)} s  ${String(times).padStart(3)} x ${key}`)
  }
  process.exitCode = status ?? 1
}

if (LOG === undefined) main(process.argv.slice(2))
else record()
