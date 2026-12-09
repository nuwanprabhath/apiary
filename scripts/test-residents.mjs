#!/usr/bin/env node
// Runs the unittest suite of every bundled resident program (resources/residents/<name>/tests) with
// the system `python3`. They are Python, so Vitest never reaches them; this step puts them in
// `npm run lint`, which CI's lint job, `.husky/pre-push` and the Stop hook all run.
//
// With arguments (the Stop hook passes what a branch changed), only the programs those files
// belong to; without, every program.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = join(import.meta.dirname, '..')
const RESIDENTS = join(ROOT, 'resources', 'residents')

const all = readdirSync(RESIDENTS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(join(RESIDENTS, e.name, 'tests')))
  .map((e) => e.name)
const touched = process.argv.slice(2)
  .map((f) => /^resources\/residents\/([^/]+)\//.exec(f)?.[1])
  .filter((name) => name !== undefined)
const programs = touched.length > 0 || process.argv.length > 2 ? all.filter((name) => touched.includes(name)) : all

let failed = 0
for (const name of programs) {
  const r = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests', '-t', '.'], {
    cwd: join(RESIDENTS, name),
    encoding: 'utf8',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  })
  if (r.error) {
    console.error(`lint:residents: could not run python3 (${r.error.message}). Install Python 3, then re-run \`npm run lint:residents\`.`)
    process.exit(1)
  }
  const summary = r.stderr.trim().split('\n').slice(-3).join(' ')
  if (r.status === 0) {
    console.log(`lint:residents: ${name}: ${summary}`)
  } else {
    failed++
    console.error(`lint:residents: ${name}'s Python tests failed (resources/residents/${name}/tests):\n${r.stdout}${r.stderr}`)
  }
}
process.exit(failed > 0 ? 1 : 0)
