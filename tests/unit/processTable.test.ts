import { describe, expect, it, vi } from 'vitest'
import { parseProcessTable, readProcessTable } from '../../src/main/exec/processTable'

describe('one reading of the machine\'s processes', () => {
  it('knows each one\'s parent, age and command line, and which are below Apiary', () => {
    const table = parseProcessTable(['  1 0 2-03:04:05 /sbin/launchd', ' 10 1 00:02 apiary', '11 10 01:00 zsh -l', '12 11 00:01 claude --resume x', '20 1 00:01 claude', '30 31 00:01 a', '31 30 00:01 b', 'nonsense'].join('\n'), { self: 10 })
    expect(table.rows.get(1)).toEqual({ pid: 1, ppid: 0, runningMs: ((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000, args: '/sbin/launchd' })
    expect([10, 11, 12, 20, 30, 99].map((pid) => table.isOwn(pid))).toEqual([true, true, true, false, false, false])
  })

  it('takes what a person runs in a shell tab for theirs, though Apiary started the shell', () => {
    const rows = [' 10 1 00:02 apiary', '11 10 01:00 zsh -l', '12 11 00:01 agy', '13 12 00:01 node', '20 10 01:00 claude', '30 1 00:01 agy']
    const table = parseProcessTable(rows.join('\n'), { self: 10, shellTabs: new Set([11]) })
    expect([12, 13, 20, 30].map((pid) => [table.isOwn(pid), table.isInShellTab(pid)])).toEqual([[false, true], [false, true], [true, false], [false, false]])
  })

  it('misses no program for what its arguments hold', () => {
    const args = 'claude a\u2028b\u2029c'
    expect(parseProcessTable(`12 1 00:01 ${args}`).rows.get(12)?.args).toBe(args)
  })

  it('is not an empty machine when it cannot be made', async () => {
    expect(await readProcessTable({}, () => Promise.reject(new Error('denied')))).toBe('failed')
    vi.stubEnv('PATH', '/nowhere')
    expect(await readProcessTable()).toBe('no ps')
    vi.unstubAllEnvs()
    expect(await readProcessTable({}, () => Promise.resolve(''))).toMatchObject({ rows: new Map() })
  })
})
