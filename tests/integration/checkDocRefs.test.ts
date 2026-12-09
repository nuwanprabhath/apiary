import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { git, initRepo } from '../fixtures/gitRepo'

const SCRIPT = resolve('scripts/check-doc-refs.mjs')

let repo = ''
const checkDocRefs = () => spawnSync(process.execPath, [SCRIPT], { cwd: repo, encoding: 'utf8' })

beforeEach(() => {
  repo = initRepo(mkdtempSync(join(tmpdir(), 'apiary-docrefs-')))
  mkdirSync(join(repo, 'tests', 'unit', 'desk'), { recursive: true })
  writeFileSync(join(repo, 'tests', 'unit', 'desk', 'deskRow.test.ts'), 'export {}\n')
  writeFileSync(join(repo, 'CLAUDE.md'), 'Tests: `tests/unit/desk/deskRow.test.ts`, also [the test](tests/unit/desk/deskRow.test.ts).\n')
})
afterEach(() => { rmSync(repo, { recursive: true, force: true }) })

describe('check-doc-refs reads what git tracks', () => {
  it('tells an agent that named a new, not yet added file to git add it (2026-11-25, 2026-12-09)', () => {
    const run = checkDocRefs()
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('`tests/unit/desk/deskRow.test.ts` — exists but git does not track it yet; `git add` the new file')
    expect(run.stderr).not.toContain('no such')
    expect(run.stderr).toContain('stage new files first')
  })

  it('passes once the new file is added', () => {
    git(repo, 'add', '-N', 'tests/unit/desk/deskRow.test.ts')
    expect(checkDocRefs().status).toBe(0)
  })

  it('still calls a path that is nowhere on disk missing, without the git add hint', () => {
    writeFileSync(join(repo, 'CLAUDE.md'), 'Tests: `tests/unit/desk/gone.test.ts`.\n')
    const run = checkDocRefs()
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('`tests/unit/desk/gone.test.ts` — no such path')
    expect(run.stderr).not.toContain('git add')
  })
})
