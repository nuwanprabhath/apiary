import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import { ChatManager } from '../../src/main/chat/chatManager'
import { ProcessIsolationService, unscopedIsolation, type ProcessKill } from '../../src/main/exec/processIsolation'
import { createExec } from '../../src/main/exec/run'
import { launchDetached } from '../../src/main/exec/launchDetached'
import { spawnLoginShell } from '../../src/main/exec/spawnLoginShell'
import { PtyManager } from '../../src/main/pty/ptyManager'
import { stubAccounts } from '../fixtures/launchAccounts'
import { stays } from '../fixtures/stays'
import { claudeChatOf } from '../fixtures/claudeChatOf'

/**
 * Real processes killed the way systemd-oomd kills them (SIGKILL from outside): the exit says so,
 * the kill is reported once, and Apiary's own stop is never mistaken for one. Isolation is off here
 * (no systemd scope on a Mac or CI), so a kill from outside is `outside` rather than `memory`.
 */
const FAKE_CLAUDE = resolve(__dirname, '../fixtures/fake-claude-chat.mjs')
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c() })

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-kill-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

const pidOf = (iso: ReturnType<typeof unscopedIsolation>, ref: string): number => {
  const found = iso.live().find((p) => p.owner.ref === ref)
  if (found === undefined) throw new Error(`${ref} is not running`)
  return found.pid
}

describe('a process killed from outside', () => {
  it('a login-shell child killed with SIGKILL exits with cause `outside` and is reported; one Apiary stops is not', async () => {
    const isolation = unscopedIsolation()
    const heard: ProcessKill[] = []
    isolation.onKilled((k) => heard.push(k))
    const owner = { kind: 'resident' as const, ref: 'regent' }
    const victim = spawnLoginShell({ command: { bin: 'sleep', flags: ['30'] }, cwd: tempDir(), stdin: 'ignore', envRules: null, isolate: { isolation, owner } })
    await expect.poll(() => isolation.live().length).toBe(1)
    process.kill(pidOf(isolation, 'regent'), 'SIGKILL')
    expect(await victim.exited).toMatchObject({ signal: 'SIGKILL', cause: 'outside' })
    expect(heard).toEqual([expect.objectContaining({ owner, cause: 'outside' })])

    const stopped = spawnLoginShell({ command: { bin: 'sleep', flags: ['30'] }, cwd: tempDir(), stdin: 'ignore', envRules: null, isolate: { isolation, owner } })
    await stopped.stop(50)
    expect((await stopped.exited).cause).toBeNull()
    expect(heard).toHaveLength(1)
    expect(isolation.live()).toEqual([])
  })

  it('a terminal whose process is killed from outside is reported; one Apiary kills is not', async () => {
    const isolation = unscopedIsolation()
    const heard: ProcessKill[] = []
    isolation.onKilled((k) => heard.push(k))
    const ptys = new PtyManager(undefined, null, isolation)
    cleanups.push(() => ptys.killAll(1000))
    const cwd = tempDir()
    ptys.spawn({ id: 'victim', cwd, command: 'exec sleep 30' })
    ptys.spawn({ id: 'ours', cwd, command: 'exec sleep 30' })
    await expect.poll(() => isolation.live().length).toBe(2)
    process.kill(pidOf(isolation, 'victim'), 'SIGKILL')
    expect(await ptys.killAndWait('ours', 1000)).not.toBe('alive')
    await expect.poll(() => heard.map((k) => k.owner)).toEqual([{ kind: 'terminal', ref: 'victim' }])
    await expect.poll(() => isolation.live()).toEqual([])
    expect(heard).toHaveLength(1)
  })

  it("a chat whose claude is killed says why in its error, which is what Regent's stopped note carries", async () => {
    const isolation = unscopedIsolation()
    const session = asSessionId('11111111-2222-3333-4444-555555555555')
    let last: ChatState | null = null
    const chats = new ChatManager({ chatOf: claudeChatOf({ claudeBin: () => FAKE_CLAUDE, accounts: stubAccounts(), isolation }), accounts: stubAccounts(), onChange: (s) => { last = s } })
    cleanups.push(() => chats.stopAll())
    chats.start(session, tempDir())
    await expect.poll(() => isolation.live().length).toBe(1)
    process.kill(pidOf(isolation, session), 'SIGKILL')
    await expect.poll(() => last?.status).toBe('exited')
    expect((last as ChatState | null)?.error).toContain('killed from outside Apiary (SIGKILL)')
  })
})

/**
 * A stand-in agent that starts one child in a session of its own (as Claude Code starts its tool
 * commands) and one in its own group, writes both pids to its pid file, and with `stubborn` ignores
 * the signals a kill sends first; with `tool-ignores-term` its own-session child ignores SIGTERM.
 */
const AGENT = `const { spawn } = require('node:child_process')
const own = process.argv.includes('tool-ignores-term')
  ? spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1e6)"], { detached: true, stdio: 'ignore' })
  : spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
const same = spawn('sleep', ['60'], { stdio: 'ignore' })
if (process.argv.includes('stubborn')) { process.on('SIGHUP', () => {}); process.on('SIGTERM', () => {}) }
require('node:fs').writeFileSync(process.argv[2], JSON.stringify([own.pid, same.pid]))
setInterval(() => {}, 1e6)
`
/** Alive and not a zombie. */
const running = (pid: number): boolean => {
  if (!alive(pid)) return false
  try { return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)]).toString().trim().startsWith('Z') } catch { return false }
}
const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch { return false }
}

function agentIn(dir: string, stubborn = false, toolIgnoresTerm = false): { command: string; script: string; pidFile: string; pids: () => number[] } {
  const script = join(dir, 'agent.cjs')
  const pidFile = join(dir, 'pids.json')
  writeFileSync(script, AGENT)
  const pids = (): number[] => {
    const found = existsSync(pidFile) ? (JSON.parse(readFileSync(pidFile, 'utf8')) as number[]) : []
    cleanups.push(() => { for (const p of found) if (alive(p)) process.kill(p, 'SIGKILL') })
    return found
  }
  const extra = `${stubborn ? ' stubborn' : ''}${toolIgnoresTerm ? ' tool-ignores-term' : ''}`
  return { command: `exec '${process.execPath}' '${script}' '${pidFile}'${extra}`, script, pidFile, pids }
}

async function runningAgent(stubborn = false, toolIgnoresTerm = false, isolation = unscopedIsolation()): Promise<{ ptys: PtyManager; pids: number[]; dir: string }> {
  const ptys = new PtyManager(undefined, null, isolation)
  cleanups.push(() => ptys.killAll(1000))
  const dir = tempDir()
  const agent = agentIn(dir, stubborn, toolIgnoresTerm)
  ptys.spawn({ id: 'agent', cwd: dir, command: agent.command, tui: true })
  await expect.poll(() => agent.pids().length, { timeout: 10_000 }).toBe(2)
  return { ptys, pids: agent.pids(), dir }
}

describe('ending an agent ends what it started', { timeout: 20_000 }, () => {
  it('a terminal killed with killAndWait leaves neither its own-session nor its same-group child', async () => {
    const { ptys, pids } = await runningAgent()
    expect(await ptys.killAndWait('agent', 1000)).toBe('exited')
    await expect.poll(() => pids.filter(alive), { timeout: 5000 }).toEqual([])
  })

  it('nothing is left behind when `ps` is as slow as a busy machine makes it', async () => {
    const exec = createExec({ scope: 'exec', timeoutMs: 5000 })
    // The slowest of 60 `ps -A` on a Mac running a test suite and an antivirus scan took 1.4 s.
    const slowPs = (_file: string, args: string[], cwd: string): Promise<string> => exec('sh', ['-c', 'sleep 1.5; exec ps "$@"', 'ps', ...args], cwd)
    const { ptys, pids } = await runningAgent(false, false, new ProcessIsolationService({ platform: 'aix', exec: slowPs, setOomScore: null }))
    expect(await ptys.killAndWait('agent', 1000)).toBe('exited')
    await expect.poll(() => pids.filter(alive), { timeout: 5000 }).toEqual([])
  })

  it('a terminal that ignores its hangup is SIGKILLed and still leaves nothing behind', async () => {
    const { ptys, pids } = await runningAgent(true)
    expect(await ptys.killAndWait('agent', 300)).toBe('killed')
    await expect.poll(() => pids.filter(alive), { timeout: 5000 }).toEqual([])
  })

  it('on quit, killAll has ended a tool command that ignores SIGTERM by the time it resolves', async () => {
    const { ptys, pids } = await runningAgent(false, true)
    await ptys.killAll(1000)
    // Main exits right after killAll on quit, taking any pending SIGKILL timer with it. A zombie
    // waiting for init to collect it runs nothing.
    expect(pids.filter(running)).toEqual([])
  })

  it('a tab closed just before quit has what its agent left ended by the time killAll resolves', async () => {
    const { ptys, pids } = await runningAgent(false, true)
    let exited = false
    ptys.onExit(() => { exited = true })
    ptys.kill('agent')
    await expect.poll(() => exited, { timeout: 5000 }).toBe(true)
    await ptys.killAll(1000)
    expect(pids.filter(running)).toEqual([])
  })

  it('killAndWait gives the agent its whole grace after the hangup, however long recording its tree took', async () => {
    const isolation = unscopedIsolation()
    const record = isolation.beforeKill.bind(isolation)
    // A slow `ps`: the tree is recorded, and the hangup sent, only when the test says so.
    let recorded = (): void => {}
    const gate = new Promise<void>((r) => { recorded = r })
    isolation.beforeKill = async (...args) => { await gate; return record(...args) }
    const ptys = new PtyManager(undefined, null, isolation)
    cleanups.push(() => ptys.killAll(1000))
    const dir = tempDir()
    const script = join(dir, 'slowHup.cjs')
    const ready = join(dir, 'ready')
    // Exits 300 ms after its hangup, well inside an 800 ms grace.
    writeFileSync(script, `process.on('SIGHUP', () => setTimeout(() => process.exit(0), 300)); require('node:fs').writeFileSync(process.argv[2], ''); setInterval(() => {}, 1e6)`)
    ptys.spawn({ id: 'agent', cwd: dir, command: `exec '${process.execPath}' '${script}' '${ready}'`, tui: true })
    await expect.poll(() => existsSync(ready), { timeout: 10_000 }).toBe(true)
    const pid = ptys.tuiProcesses().get('agent')?.pid ?? -1
    const result = ptys.killAndWait('agent', 800)
    // Longer than the grace: nothing is signalled before the hangup.
    await stays(() => alive(pid), 1000, 'the agent left alone until its hangup')
    recorded()
    expect(await result).toBe('exited')
  })

  it('a chat or resident stopped through spawnLoginShell leaves nothing behind', async () => {
    const dir = tempDir()
    const agent = agentIn(dir)
    const proc = spawnLoginShell({
      command: { bin: process.execPath, flags: [agent.script, agent.pidFile] }, cwd: dir, stdin: 'ignore', detached: true, envRules: null,
      isolate: { isolation: unscopedIsolation(), owner: { kind: 'chat', ref: 'c' } },
    })
    cleanups.push(() => proc.stop(50))
    await expect.poll(() => agent.pids().length, { timeout: 10_000 }).toBe(2)
    const pids = agent.pids()
    await proc.stop(1000)
    await expect.poll(() => pids.filter(alive), { timeout: 5000 }).toEqual([])
  })

  it('a plain shell terminal killed leaves the job its user detached (nohup, setsid) running', async () => {
    const ptys = new PtyManager(undefined, null, unscopedIsolation())
    cleanups.push(() => ptys.killAll(1000))
    const dir = tempDir()
    const marker = join(dir, 'job.pid')
    ptys.spawn({ id: 'shell', cwd: dir, command: `nohup sleep 60 >/dev/null 2>&1 & echo $! > '${marker}'; exec sleep 60` })
    await expect.poll(() => existsSync(marker) && readFileSync(marker, 'utf8') !== '', { timeout: 10_000 }).toBe(true)
    const job = Number(readFileSync(marker, 'utf8'))
    cleanups.push(() => { if (alive(job)) process.kill(job, 'SIGKILL') })
    // `$!` is written as soon as the shell forks; the job is detached only once nohup has ignored
    // SIGHUP and run sleep. Killing the shell before that hangs it up with the shell, on a busy machine.
    const command = (): string => { try { return execFileSync('ps', ['-o', 'comm=', '-p', String(job)], { encoding: 'utf8' }).trim() } catch { return '' } }
    await expect.poll(() => command().endsWith('sleep'), { timeout: 10_000 }).toBe(true)
    expect(await ptys.killAndWait('shell', 1000)).not.toBe('alive')
    await ptys.killAll(1000)
    expect(alive(job)).toBe(true)
  })

  it('a program launched detached (VS Code) is not touched when an agent is killed', async () => {
    const marker = join(tempDir(), 'detached.pid')
    launchDetached('sh', ['-c', `echo $$ > '${marker}'; exec sleep 60`], 'exec')
    await expect.poll(() => existsSync(marker) && readFileSync(marker, 'utf8').trim() !== '').toBe(true)
    const detached = Number(readFileSync(marker, 'utf8').trim())
    cleanups.push(() => { if (alive(detached)) process.kill(detached, 'SIGKILL') })
    const { ptys, pids } = await runningAgent()
    await ptys.killAndWait('agent', 1000)
    await expect.poll(() => pids.filter(alive), { timeout: 5000 }).toEqual([])
    expect(alive(detached)).toBe(true)
  })
})
