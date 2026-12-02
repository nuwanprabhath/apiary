import { afterEach, describe, expect, it } from 'vitest'
import { createExec } from '../../src/main/exec/run'

/**
 * An app started from the Dock or a launcher has the bare session `PATH`, so a `glab` installed by
 * Homebrew was "not found" by the issue and merge request hover card while it worked in a terminal.
 */
describe('a short-lived command', () => {
  const saved = process.env.PATH
  afterEach(() => { process.env.PATH = saved })

  it('finds tools in the package managers\' folders even when Apiary was given the bare PATH', async () => {
    process.env.PATH = '/usr/bin:/bin'
    const seen = (await createExec()('/bin/sh', ['-c', 'echo "$PATH"'], process.cwd())).trim().split(':')
    expect(seen.slice(0, 2)).toEqual(['/usr/bin', '/bin'])
    expect(seen).toContain('/opt/homebrew/bin')
    expect(seen).toContain('/usr/local/bin')
  })

  it('keeps a PATH it is given on purpose', async () => {
    const seen = (await createExec({ env: { PATH: '/only/here:/bin' } })('/bin/sh', ['-c', 'echo "$PATH"'], process.cwd())).trim()
    expect(seen).toBe('/only/here:/bin')
  })
})
