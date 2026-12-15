import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { previousRun, stalePid } from '../../src/main/app/previousRun'

const pidFile = (text: string | null): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'apiary-prevrun-')), 'apiary.pid')
  if (text !== null) writeFileSync(file, text)
  return file
}

describe('the run before this one', () => {
  it('is stale when apiary.pid names a process that is gone, and not when there is no file, it is ours, or it still runs', () => {
    expect(stalePid(pidFile('2272268\n'), 100, () => false)).toBe(2272268)
    expect(stalePid(pidFile(null), 100, () => false)).toBeNull()
    expect(stalePid(pidFile('100\n'), 100, () => false)).toBeNull()
    expect(stalePid(pidFile('2272268\n'), 100, () => true)).toBeNull()
    expect(stalePid(pidFile('nonsense'), 100, () => false)).toBeNull()
  })

  it("on Linux, the journal's oom-kill line for its scope says memory, with the time it was killed", async () => {
    const journal = [
      "1796767681.512345 Work-Laptop systemd[2550]: app-apiary-2272268.scope: systemd-oomd killed some process(es) in this unit.",
      "1796767684.100000 Work-Laptop systemd[2550]: app-apiary-2272268.scope: Failed with result 'oom-kill'.",
    ].join('\n')
    const asked: string[][] = []
    const run = await previousRun(2272268, 'linux', (file, args) => { asked.push([file, ...args]); return Promise.resolve(journal) })
    expect(asked[0]).toEqual(expect.arrayContaining(['journalctl', '--user', '-u', 'app-*-2272268.scope']))
    expect(run).toEqual({ pid: 2272268, endedAt: 1796767684100, cause: 'memory' })
  })

  it('without an oom-kill line, or off Linux, the cause is unknown', async () => {
    expect(await previousRun(5, 'linux', () => Promise.resolve('1796767684.000000 h systemd[1]: app-apiary-5.scope: Deactivated successfully.'))).toEqual({ pid: 5, endedAt: 1796767684000, cause: 'unknown' })
    expect(await previousRun(5, 'linux', () => Promise.reject(new Error('no journal')))).toEqual({ pid: 5, endedAt: null, cause: 'unknown' })
    expect(await previousRun(5, 'darwin', () => Promise.resolve(''))).toEqual({ pid: 5, endedAt: null, cause: 'unknown' })
  })
})
