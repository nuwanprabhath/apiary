#!/usr/bin/env node
/**
 * The main-process stress benchmark: real main-process classes under plain Node, against a synthetic
 * library in a temp folder and real ptys, one scenario per fresh `node --expose-gc` process.
 *
 *     node scripts/bench/mainStress.mjs <scenario|all> [smoke] [--label <name>] [--real]
 *
 * Scenarios: transcripts, search, searchChurn, tokens, knowledgeRead, screens, ptyStress (env N, RATE
 * in KB/s, FLUSH_MS), fdCycles, orphans, stall, watcher, chatLine. `real` reads ~/.claude/projects
 * (counts and times only) and runs only with `--real`. `smoke` runs each scenario small.
 * Writes `bench-results/main-stress-<label>/<scenario>.json` (gitignored); the label defaults to the
 * short git HEAD. The work is in `tests/fixtures/bench/mainStress.ts`, bundled with esbuild.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const repo = resolve(import.meta.dirname, '../..')
const SCENARIOS = ['transcripts', 'search', 'searchChurn', 'tokens', 'knowledgeRead', 'screens', 'ptyStress', 'fdCycles', 'orphans', 'stall', 'watcher', 'chatLine']
const NEEDS_LIBRARY = new Set(['transcripts', 'search', 'searchChurn', 'tokens', 'knowledgeRead', 'watcher'])

const argv = process.argv.slice(2)
const take = (flag) => {
  const at = argv.indexOf(flag)
  return at >= 0 ? argv.splice(at, 2)[1] : undefined
}
const labelArg = take('--label')
const real = argv.includes('--real')
const smoke = argv.includes('smoke')
const wanted = argv.filter((a) => a !== '--real' && a !== 'smoke')[0]
if (wanted === undefined || (wanted !== 'all' && ![...SCENARIOS, 'real'].includes(wanted))) {
  console.error(`usage: mainStress.mjs <${[...SCENARIOS, 'real', 'all'].join('|')}> [smoke] [--label <name>] [--real]`)
  process.exit(2)
}
if (wanted === 'real' && !real) {
  console.error('`real` reads your own ~/.claude/projects; pass --real to run it')
  process.exit(2)
}
const list = wanted === 'all' ? [...SCENARIOS, ...(real ? ['real'] : [])] : [wanted]
const label = labelArg ?? execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo }).toString().trim()

const outDir = join(repo, 'bench-results', `main-stress-${label}`)
mkdirSync(outDir, { recursive: true })
// In `test-results/`, which the linters skip; inside the repo so its externals resolve from node_modules.
const bundleDir = join(repo, 'test-results', 'bench-main-stress')
mkdirSync(bundleDir, { recursive: true })
// ESM, as main is: the screen worker is found beside the bundle through `import.meta.url`.
const bundle = join(bundleDir, 'mainStress.bundle.mjs')
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Only the native modules stay outside: an ESM named import from a CommonJS package (xterm) throws.
  external: ['node-pty', 'better-sqlite3'],
  alias: { '@shared': join(repo, 'src/shared') },
  logLevel: 'error',
  // The CommonJS globals some bundled modules use, as electron-vite provides them to main.
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const __filename = __fu(import.meta.url); const __dirname = __dn(__filename); const require = __cr(import.meta.url);" },
  plugins: [{
    name: 'electron-stand-in',
    setup(b) {
      b.onResolve({ filter: /^electron(-updater)?$/ }, (args) => ({ path: args.path, namespace: 'stand-in' }))
      b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
        loader: 'js',
        contents: 'const inert = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : inert), apply: () => undefined, construct: () => ({}) }); module.exports = inert',
      }))
    },
  }],
}
await build({ ...common, entryPoints: [join(repo, 'tests/fixtures/bench/mainStress.ts')], outfile: bundle })
const screenWorker = join(repo, 'src/main/pty/screenWorker.ts')
// Absent in a tree from before the worker, which is then measured as it ran: screens on main.
rmSync(join(bundleDir, 'screenWorker.js'), { force: true })
if (existsSync(screenWorker)) await build({ ...common, entryPoints: [screenWorker], outfile: join(bundleDir, 'screenWorker.js') })

const bench = mkdtempSync(join(tmpdir(), 'apiary-main-stress-'))
const env = { ...process.env, APIARY_STRESS_DIR: bench, APIARY_STRESS_SIZE: smoke ? 'smoke' : 'full', APIARY_STRESS_EMIT: join(repo, 'tests/fixtures/bench/emitOutput.mjs') }
const runScenario = (name) => spawnSync(process.execPath, ['--expose-gc', bundle, name], { cwd: repo, env, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'inherit'] })

let failed = 0
try {
  if (list.some((n) => NEEDS_LIBRARY.has(n))) {
    console.log(`generating the ${smoke ? 'smoke' : 'full'} library under ${bench}...`)
    const gen = runScenario('gen')
    if (gen.status !== 0) throw new Error('library generation failed')
  }
  for (const name of list) {
    console.log(`running ${name}...`)
    const t0 = Date.now()
    const r = runScenario(name)
    if (r.status !== 0) {
      console.error(`${name} failed (exit ${r.status})`)
      failed++
      continue
    }
    writeFileSync(join(outDir, `${name}.json`), r.stdout)
    console.log(`  ${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${join(outDir, `${name}.json`)}`)
  }
} finally {
  rmSync(bench, { recursive: true, force: true })
}
process.exit(failed === 0 ? 0 : 1)
