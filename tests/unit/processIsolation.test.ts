import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  CHILD_OOM_SCORE, ProcessIsolationService, parseShow, scopeUnit, unscopedIsolation, type ProcessKill,
} from '../../src/main/exec/processIsolation'
import { loginShellInvocation } from '../../src/main/exec/loginShell'
import { spawnLoginShell } from '../../src/main/exec/spawnLoginShell'

/** A Linux isolation whose `systemd-run` probe prints `printed` for a child spawned as pid 4242, and whose `systemctl` answers from `scopes`. */
function linux(o: { printed?: string; code?: number; scopes?: Record<string, string[]> } = {}) {
  const calls: string[][] = []
  const scores: [number, number][] = []
  const answers = new Map(Object.entries(o.scopes ?? {}))
  const isolation = new ProcessIsolationService({
    platform: 'linux',
    exec: (file, args) => {
      calls.push([file, ...args])
      const unit = args.at(-1) ?? ''
      if (args[1] === 'show') {
        const queue = answers.get(unit) ?? ['ActiveState=inactive\nResult=success']
        return Promise.resolve(queue.length > 1 ? (queue.shift() ?? '') : (queue[0] ?? ''))
      }
      return Promise.resolve('')
    },
    setOomScore: (pid, score) => { scores.push([pid, score]); return Promise.resolve() },
    probeSpawn: (file, args) => { calls.push([file, ...args]); return Promise.resolve({ pid: 4242, stdout: `${o.printed ?? '4242'}\n`, code: o.code ?? 0 }) },
    sleep: () => Promise.resolve(),
    now: () => 1_000,
  })
  return { isolation, calls, scores }
}

const inv = loginShellInvocation({ bin: 'claude', flags: ['--resume', 'abc'], positional: ['a $HOME prompt'] }, { shell: '/bin/bash', parentEnv: { PATH: '/usr/bin' } })
const owner = { kind: 'chat' as const, ref: '5f0c2a9e-1111-4222-8333-944455556666' }

describe('process isolation', () => {
  it('on Linux, when a scoped shell prints the pid it was spawned as, wraps each launch in its own scope with expansion off and the command unchanged after --', async () => {
    const { isolation, calls } = linux()
    expect(await isolation.probe()).toBe(true)
    expect(calls[0]).toContain('--expand-environment=no')
    const launch = isolation.launch(inv, owner)
    expect(launch.file).toBe('systemd-run')
    expect(launch.unit).toMatch(/^apiary-chat-5f0c2a9e-1111-4222-8333-[0-9a-f]{6}$/)
    const dash = launch.args.indexOf('--')
    expect(launch.args.slice(0, dash)).toEqual(expect.arrayContaining(['--user', '--scope', '--expand-environment=no', '--slice=app.slice', `--unit=${launch.unit ?? ''}`]))
    expect(launch.args.slice(dash + 1)).toEqual([inv.file, ...inv.args])
    expect(launch.env).toBe(inv.env)
    expect(calls.some((c) => c.join(' ') === 'systemctl --user reset-failed apiary-*')).toBe(true)
  })

  it('stays off where the pid would change, systemd-run fails, or the system is not Linux, and launches run as before', async () => {
    for (const { isolation } of [linux({ printed: '999' }), linux({ code: 1 })]) {
      expect(await isolation.probe()).toBe(false)
      expect(isolation.launch(inv, owner)).toEqual({ ...inv, unit: null })
    }
    const mac = unscopedIsolation()
    expect(await mac.probe()).toBe(false)
    expect(mac.launch(inv, owner).file).toBe('/bin/bash')
  })

  it("names a SIGKILL whose scope ended oom-kill a memory kill, once systemd has seen the scope empty, then resets the failed scope", async () => {
    const unit = 'apiary-chat-x-abcdef'
    const { isolation, calls, scores } = linux({ scopes: { [`${unit}.scope`]: ['ActiveState=active\nResult=success', 'ActiveState=failed\nResult=oom-kill'] } })
    await isolation.probe()
    const heard: ProcessKill[] = []
    isolation.onKilled((k) => heard.push(k))
    isolation.started(77, owner, unit)
    expect(scores).toEqual([[77, CHILD_OOM_SCORE]])
    expect(isolation.live()).toEqual([{ pid: 77, owner, unit }])
    expect(await isolation.ended(77, unit, 'SIGKILL', false)).toBe('memory')
    expect(heard).toEqual([{ owner, cause: 'memory', at: 1_000 }])
    expect(calls.filter((c) => c[2] === 'show')).toHaveLength(2)
    expect(calls.some((c) => c[2] === 'reset-failed' && c[3] === `${unit}.scope`)).toBe(true)
    expect(isolation.live()).toEqual([])
  })

  it('a SIGKILL Apiary sent, any other signal, or a clean exit is no kill; an unscoped SIGKILL from outside is `outside`', async () => {
    const iso = unscopedIsolation()
    const heard: ProcessKill[] = []
    iso.onKilled((k) => heard.push(k))
    iso.started(1, owner, null)
    expect(await iso.ended(1, null, 'SIGKILL', true)).toBeNull()
    iso.started(2, owner, null)
    expect(await iso.ended(2, null, 'SIGTERM', false)).toBeNull()
    iso.started(3, owner, null)
    expect(await iso.ended(3, null, null, false)).toBeNull()
    iso.started(4, owner, null)
    expect(await iso.ended(4, null, 9, false)).toBe('outside')
    expect(heard.map((k) => k.cause)).toEqual(['outside'])
  })

  it('unit names keep to the characters systemd allows, whatever the ref', () => {
    expect(scopeUnit({ kind: 'terminal', ref: 'claude:abc/def ghi' }, 'a1b2c3')).toBe('apiary-terminal-claude-abc-def-ghi-a1b2c3')
    expect(scopeUnit({ kind: 'resident', ref: '***' }, 'ffffff')).toBe('apiary-resident-x-ffffff')
    expect(parseShow('ActiveState=failed\nResult=oom-kill\n')).toEqual({ ActiveState: 'failed', Result: 'oom-kill' })
  })
})

/** A child process stand-in: emits `exit` when told. */
function fakeChild(pid: number): ChildProcess & { die: (code: number | null, signal: NodeJS.Signals | null) => void } {
  const child = new EventEmitter() as ChildProcess & { die: (code: number | null, signal: NodeJS.Signals | null) => void }
  Object.assign(child, { pid, kill: () => true, stdin: null, stdout: null, stderr: null })
  child.die = (code, signal) => { child.emit('exit', code, signal) }
  return child
}

describe('spawnLoginShell with isolation', () => {
  it('starts the scoped command, and its exit says a SIGKILL from outside was one', async () => {
    const { isolation } = linux({ scopes: {} })
    await isolation.probe()
    let spawned: { file: string; args: string[] } | null = null
    const child = fakeChild(31)
    const proc = spawnLoginShell({ command: { bin: 'claude', flags: [] }, cwd: '/', stdin: 'ignore', isolate: { isolation, owner } }, (file, args) => {
      spawned = { file, args }
      return child
    })
    expect(spawned).toMatchObject({ file: 'systemd-run' })
    child.die(null, 'SIGKILL')
    expect(await proc.exited).toEqual({ code: null, signal: 'SIGKILL', cause: 'outside' })
  })

  it("its own stop's SIGKILL is not a kill from outside", async () => {
    const iso = unscopedIsolation()
    const child = fakeChild(32)
    const proc = spawnLoginShell({ command: { bin: 'claude', flags: [] }, cwd: '/', stdin: 'ignore', isolate: { isolation: iso, owner } }, () => child)
    proc.signal('SIGKILL')
    child.die(null, 'SIGKILL')
    expect((await proc.exited).cause).toBeNull()
  })
})
