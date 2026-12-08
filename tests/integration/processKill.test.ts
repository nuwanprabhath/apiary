import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import { ChatManager } from '../../src/main/chat/chatManager'
import { unscopedIsolation, type ProcessKill } from '../../src/main/exec/processIsolation'
import { spawnLoginShell } from '../../src/main/exec/spawnLoginShell'
import { PtyManager } from '../../src/main/pty/ptyManager'
import { stubAccounts } from '../fixtures/launchAccounts'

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
    const victim = spawnLoginShell({ command: { bin: 'sleep', flags: ['30'] }, cwd: tempDir(), stdin: 'ignore', isolate: { isolation, owner } })
    await expect.poll(() => isolation.live().length).toBe(1)
    process.kill(pidOf(isolation, 'regent'), 'SIGKILL')
    expect(await victim.exited).toMatchObject({ signal: 'SIGKILL', cause: 'outside' })
    expect(heard).toEqual([expect.objectContaining({ owner, cause: 'outside' })])

    const stopped = spawnLoginShell({ command: { bin: 'sleep', flags: ['30'] }, cwd: tempDir(), stdin: 'ignore', isolate: { isolation, owner } })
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
    const chats = new ChatManager({ claudeBin: () => FAKE_CLAUDE, accounts: stubAccounts(), onChange: (s) => { last = s }, isolation })
    cleanups.push(() => chats.stopAll())
    chats.start(session, tempDir())
    await expect.poll(() => isolation.live().length).toBe(1)
    process.kill(pidOf(isolation, session), 'SIGKILL')
    await expect.poll(() => last?.status).toBe('exited')
    expect((last as ChatState | null)?.error).toContain('killed from outside Apiary (SIGKILL)')
  })
})
