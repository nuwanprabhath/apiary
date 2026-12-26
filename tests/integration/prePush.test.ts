import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const HOOK = resolve(__dirname, '../../.husky/pre-push')
const SHA = 'a'.repeat(40)
const NONE = '0'.repeat(40)
let dir: string
let log: string
// Made once: a virus scanner reads each new script the first time it starts.
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-pre-push-'))
  log = join(dir, 'calls')
  for (const name of ['node', 'npm', 'git']) {
    writeFileSync(join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n[ ${name} = git ] && echo ${SHA}\ncase "$*" in *$FAILING*) exit 1 ;; esac\nexit 0\n`)
    chmodSync(join(dir, name), 0o755)
  }
})
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

/** Runs the hook on `refs` with stand-ins for node, npm and git that log each call; one matching `failing` fails. */
function prePush(refs: string[], failing = 'nothing'): { status: number | null; calls: string[] } {
  writeFileSync(log, '')
  const env: NodeJS.ProcessEnv = { ...process.env, FAILING: failing, PATH: `${dir}${delimiter}${process.env.PATH ?? ''}` }
  delete env.APIARY_CADENCE_DEFER
  const { status } = spawnSync('/bin/sh', ['-e', HOOK], { input: `${refs.join('\n')}\n`, env })
  return { status, calls: readFileSync(log, 'utf8').split('\n').filter((l) => /^(npm|node)/.test(l) && !l.includes('pushed-commits-gate')) }
}

const to = (ref: string, sha = SHA): string => `refs/local ${sha} ${ref} ${NONE}`

describe('what a push runs on this machine first', () => {
  it('nothing for a release candidate, which CI judges, nor for deleting its branch', () => {
    expect(prePush([to('refs/heads/release/1.2.3')])).toEqual({ status: 0, calls: [] })
    expect(prePush([to('refs/heads/release/1.2.3', NONE)])).toEqual({ status: 0, calls: [] })
  })

  it('nothing for chosen checks, which CI runs, nor for deleting their branch', () => {
    expect(prePush([to('refs/heads/ci/my-branch-1234567890')])).toEqual({ status: 0, calls: [] })
    expect(prePush([to('refs/heads/ci/my-branch-1234567890', NONE)])).toEqual({ status: 0, calls: [] })
  })

  it('only the gates for a release: main and its tag on a commit CI passed', () => {
    const { status, calls } = prePush([to('refs/heads/main'), to('refs/tags/v1.2.3')])
    expect(status).toBe(0)
    expect(calls).toEqual([
      `node scripts/release-ci-gate.mjs ${SHA}`, 'npm run audit', 'node scripts/quality-cadence.mjs check',
      'node scripts/quality-cadence.mjs', `node scripts/release-artifacts.mjs find ${SHA}`,
    ])
  })

  it('refuses a tag CI has not passed, while a quality skill is due, or with a known vulnerability', () => {
    expect(prePush([to('refs/tags/v1.2.3')], 'release-ci-gate').status).toBe(1)
    expect(prePush([to('refs/tags/v1.2.3')], 'quality-cadence').status).toBe(1)
    expect(prePush([to('refs/tags/v1.2.3')], 'audit').status).toBe(1)
  })

  it('the coverage run for main on a commit CI has not passed, and refuses when it fails', () => {
    expect(prePush([to('refs/heads/main')], 'release-artifacts').calls.slice(-3)).toEqual(['npm run typecheck', 'npm run lint', 'npm run test:coverage'])
    expect(prePush([to('refs/heads/main')], 'r[eu][ln]').status).toBe(1)
  })

  it('typecheck, lint and the unit tests for any other branch, even beside a release candidate', () => {
    expect(prePush([to('refs/heads/release/1.2.3'), to('refs/heads/feature')]).calls).toEqual(['npm run typecheck', 'npm run lint', 'npm run test:unit'])
  })
})
