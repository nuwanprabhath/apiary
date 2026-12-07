import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The nightly clock run (#59): how it fakes the date, and how it reports. */
const workflow = readFileSync(join(__dirname, '../../.github/workflows/nightly-clock.yml'), 'utf8')
const job = (name: string): string => {
  const start = workflow.indexOf(`\n  ${name}:\n`)
  if (start === -1) throw new Error(`no job ${name}`)
  const next = workflow.slice(start + 1).search(/\n {2}\w[\w-]*:\n/)
  return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next)
}

describe('the nightly clock workflow', () => {
  it('fakes the clock with libfaketime 0.9.13 built from its checksummed release, never Ubuntu\'s 0.9.10', () => {
    expect(workflow).not.toMatch(/apt-get install[^\n]*faketime/)
    expect(workflow).toContain('libfaketime/archive/refs/tags/v0.9.13.tar.gz')
    expect(workflow).toMatch(/sha256sum -c -/)
  })

  it('closes the issue only once every entry of the run passed, never from one entry\'s success', () => {
    expect(job('clock')).not.toMatch(/gh issue close/)
    const close = job('close')
    expect(close).toMatch(/needs: clock/)
    expect(close).toMatch(/needs\.clock\.result == 'success'/)
    expect(close).toMatch(/gh issue close/)
  })
})
