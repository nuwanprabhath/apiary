import { describe, expect, it, vi } from 'vitest'
import { ProcessTree, descendants, parsePs, type ProcessRow } from '../../src/main/exec/processTree'

const SELF = 100
/**
 * Apiary (100, group 100) started an agent (200, its own group); the agent started a tool command in
 * a session of its own (300, group 300) with a child (301), a helper in its own group (201), and a
 * non-detached child of Apiary sits in Apiary's group (202, under the agent). 400 is unrelated.
 */
const ROWS: ProcessRow[] = [
  { pid: 1, ppid: 0, pgid: 1 },
  { pid: SELF, ppid: 1, pgid: 100 },
  { pid: 200, ppid: SELF, pgid: 200 },
  { pid: 201, ppid: 200, pgid: 200 },
  { pid: 202, ppid: 200, pgid: 100 },
  { pid: 300, ppid: 200, pgid: 300 },
  { pid: 301, ppid: 300, pgid: 300 },
  { pid: 400, ppid: 1, pgid: 400 },
]
const PS = ROWS.map((r) => `  ${r.pid}  ${r.ppid}  ${r.pgid}`).join('\n')

describe('process tree', () => {
  it('reads ps output, skipping lines that are not three numbers', () => {
    expect(parsePs(`${PS}\n\n  garbage line\n`)).toEqual(ROWS)
  })

  it("finds every descendant and their groups, never Apiary's group or init's", () => {
    const snap = descendants(ROWS, 200, SELF)
    expect(snap.pids).toEqual([201, 202, 300, 301])
    expect(snap.groups).toEqual([200, 300])
    expect(snap.ownGroupPids).toEqual([202])
    expect(descendants([...ROWS, { pid: 500, ppid: 200, pgid: 1 }], 200, SELF).groups).not.toContain(1)
  })

  it('takes one ps and gives null, not an error, when it fails', async () => {
    const calls: string[][] = []
    const tree = new ProcessTree({ exec: (file, args) => { calls.push([file, ...args]); return Promise.resolve(PS) }, selfPid: SELF })
    expect((await tree.snapshot(200))?.groups).toEqual([200, 300])
    expect(calls).toEqual([['ps', '-A', '-o', 'pid=,ppid=,pgid=']])
    expect(await new ProcessTree({ exec: () => Promise.reject(new Error('no ps')), selfPid: SELF }).snapshot(200)).toBeNull()
  })

  it('gives null when ps never answers, so a kill is not held up for good', async () => {
    vi.useFakeTimers()
    try {
      const snap = new ProcessTree({ exec: () => new Promise<string>(() => {}), selfPid: SELF }).snapshot(200)
      await vi.advanceTimersByTimeAsync(5000)
      expect(await snap).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('SIGTERMs each recorded group, then SIGKILLs only the ones still there after the grace', async () => {
    const living = new Set([-200, -300, 202])
    const sent: [number, string | 0][] = []
    let slept = 0
    const tree = new ProcessTree({
      exec: () => Promise.resolve(PS),
      selfPid: SELF,
      kill: (pid, sig) => {
        if (!living.has(pid)) throw new Error('ESRCH')
        sent.push([pid, sig])
        if (sig === 'SIGTERM' && pid !== -300) living.delete(pid)
        if (sig === 'SIGKILL') living.delete(pid)
      },
      sleep: () => { slept++; return Promise.resolve() },
    })
    const snap = await tree.snapshot(200)
    if (snap === null) throw new Error('no snapshot')
    expect(await tree.reap(snap, 2000)).toBe(3)
    expect(sent.filter(([, s]) => s === 'SIGTERM').map(([p]) => p)).toEqual([-200, -300, 202])
    expect(sent.filter(([, s]) => s === 'SIGKILL')).toEqual([[-300, 'SIGKILL']])
    expect(slept).toBe(40)
    expect(sent.some(([p]) => p === -SELF || p === SELF || p === -1)).toBe(false)
  })

  it('does not wait when nothing recorded is still running', async () => {
    let slept = 0
    const tree = new ProcessTree({
      exec: () => Promise.resolve(PS), selfPid: SELF,
      kill: () => { throw new Error('ESRCH') },
      sleep: () => { slept++; return Promise.resolve() },
    })
    const snap = await tree.snapshot(200)
    if (snap === null) throw new Error('no snapshot')
    expect(await tree.reap(snap)).toBe(0)
    expect(slept).toBe(0)
  })
})
