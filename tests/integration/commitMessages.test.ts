import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { git, initRepo } from '../fixtures/gitRepo'

const commitlint = (message: string) =>
  spawnSync(resolve('node_modules/.bin/commitlint'), [], { input: message, encoding: 'utf8' })

// Rejected by the 100-column footer cap in agent runs (gdpr Q1, arch-impl T46), word for word.
const REASON = 'No-Red-Test-Reason: the whole component suite is the failing test; it fails to import on the previous commit and passes now.'
const MESSAGE = `test(component): 1.0.1 — a subject\n\nA body line.\n\n${REASON}\n`

describe('a commit can carry the one-line reason trailer the Stop hooks read', () => {
  it('commitlint takes a reason trailer longer than 100 columns', () => {
    const run = commitlint(MESSAGE)
    expect(run.stdout + run.stderr).not.toContain('footer-max-line-length')
    expect(run.status).toBe(0)
  })

  it('git reads that trailer whole, which it does not when the value is wrapped', () => {
    const repo = initRepo(mkdtempSync(join(tmpdir(), 'apiary-trailer-')))
    const read = (message: string): string => {
      writeFileSync(join(repo, 'msg'), message)
      git(repo, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-F', 'msg')
      return git(repo, 'log', '-1', '--format=%(trailers:key=No-Red-Test-Reason,valueonly)').trim()
    }
    expect(read(MESSAGE)).toBe(REASON.slice('No-Red-Test-Reason: '.length))
    expect(read(MESSAGE.replace('; it fails', ';\nit fails'))).toBe('')
  })

  it('commitlint still holds the header to 150 characters', () => {
    expect(commitlint(`test: ${'x'.repeat(150)}\n`).status).not.toBe(0)
  })
})
