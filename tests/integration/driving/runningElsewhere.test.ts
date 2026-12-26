/**
 * One answer to "is it running?", for an agent that is not Claude and for one run by hand in a shell tab: the real
 * services and the real process list, against programs with the agents' names.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { shellPtyId } from '@shared/domain/ptyId'
import { errorMessage } from '@shared/errors'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { flattenTree } from '@shared/treeWalk'
import { FRESH_CHOICES } from '../../../src/main/app/providersContainer'
import type { Services } from '../../../src/main/app/servicesContainer'
import { SessionOpenElsewhereError } from '../../../src/main/chat/openElsewhere'
import { buildServices } from '../../fixtures/buildService'
import { makeSession } from '../../fixtures/makeSession'
import { must } from '../../fixtures/must'
import { antigravityKit } from '../../providers/antigravity/kit'

// New ones in every run: the process list is the whole computer's, so a second run of this file would find, and end, this one's programs.
const [AGY, AGY_TOO, CLAUDE] = [asSessionId(randomUUID()), asSessionId(randomUUID()), asSessionId(randomUUID())]

let home: string
let built: Services
const outside: number[] = []

/** Something named `agy` that says it is up and only stays: what the process list shows is all that counts. */
const strayAgy = (): string => {
  const bin = join(home, 'stray', 'agy')
  mkdirSync(join(home, 'stray'), { recursive: true })
  writeFileSync(bin, "#!/usr/bin/env node\nrequire('node:fs').writeFileSync(`${__filename}.${process.pid}`, '')\nsetTimeout(() => {}, 120_000)\n", { mode: 0o755 })
  return bin
}

/**
 * Started by a shell that leaves at once, so it is not below this process, as a person's own terminal is not. Until it
 * is up, the process list has `sh` or `env` under its pid, not `agy`.
 */
async function runOutside(...args: string[]): Promise<number> {
  const bin = strayAgy()
  const pid = Number(execFileSync('/bin/sh', ['-c', '"$0" "$@" >/dev/null 2>&1 & echo $!', bin, ...args], { encoding: 'utf8' }).trim())
  outside.push(pid)
  await vi.waitFor(() => { expect(existsSync(`${bin}.${String(pid)}`)).toBe(true) }, { timeout: 15_000, interval: 20 })
  return pid
}

/** Types a command into one of Apiary's own shell tabs. */
async function runInShellTab(id: SessionId, command: string): Promise<void> {
  await built.service.openShell(id, '1')
  built.service.pty.write(shellPtyId(id, '1'), `${command}\r`)
}

const isLive = async (id: SessionId): Promise<boolean | undefined> => flattenTree(await built.service.tree()).get(id)?.isLive
const refusalOf = async (start: () => Promise<unknown>): Promise<unknown> => start().then(() => null, (e: unknown) => e)

beforeEach(async () => {
  vi.stubEnv('SHELL', '/bin/sh')
  home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-running-')))
  const work = join(home, 'work')
  for (const dir of [work, join(home, 'program'), join(home, '.claude', 'projects')]) mkdirSync(dir, { recursive: true })
  const program = antigravityKit.install(join(home, 'program'))
  const { binary } = program
  // One it does not have, it forgets: the chat goes on under a new id, and the terminal ends.
  antigravityKit.store(program, home, [AGY, AGY_TOO].map((id) => ({ id, cwd: work, title: id, updatedAtMs: 1, turns: [{ you: 'Hello', agent: 'Hello.' }] })))
  built = buildServices({
    configRoot: join(home, '.claude'), dbPath: join(home, 'apiary.db'), homeDir: home, claudeBin: join(home, 'no-claude'),
    accountsOutside: { exec: async () => '', platform: 'linux' },
    providers: { ...FRESH_CHOICES, settings: () => ({ ...FRESH_CHOICES.settings(), providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { ...DEFAULT_PROVIDER_PREFS.antigravity, enabled: true, binary } } }) },
  })
  const journal = must(built.providers.get('antigravity').journal, 'a journal')
  for (const sessionId of [AGY, AGY_TOO]) await journal.create({ sessionId, cwd: work, title: sessionId, startedAtMs: 1 })
  makeSession(join(home, '.claude', 'projects'), '-w', { sessionId: CLAUDE, cwd: work, title: 'Claude work' })
  await built.service.refresh()
  await built.service.importSessions([AGY, AGY_TOO, CLAUDE], [])
})

afterEach(async () => {
  await built.service.chat.stopAll()
  await built.service.dispose()
  for (const pid of outside.splice(0)) { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
})

describe('a conversation of another agent, open outside Apiary', () => {
  it('is marked as running, named as the conflict, and refused by a chat, a terminal and Remove', async () => {
    const { chat } = built.service
    const pid = await runOutside('--conversation', AGY)
    await built.service.refresh()
    expect([await isLive(AGY), await isLive(AGY_TOO)]).toEqual([true, false])
    expect(await built.service.checkConflict(AGY)).toEqual({ sessionId: AGY, pid })
    const refusals = [await refusalOf(() => chat.start(AGY, { takeOver: true })), await refusalOf(() => built.service.resume(AGY))]
    for (const refusal of refusals) expect(refusal).toBeInstanceOf(SessionOpenElsewhereError)
    expect(new Set(refusals.map(errorMessage)).size).toBe(1)
    expect(errorMessage(refusals[0])).toContain('Antigravity is already running this session')
    await expect(built.service.removeSession(AGY)).rejects.toThrow('Antigravity is still running this conversation outside Apiary')
    expect([...built.service.pty.tuiProcesses().keys()]).toEqual([])
  }, 30_000)

  it('opens anyway in a terminal, and then in a chat, for the person who said so', async () => {
    const { chat, pty } = built.service
    await runOutside('--conversation', AGY)
    await built.service.resume(AGY, null, true)
    expect(pty.has(AGY)).toBe(true)
    // Another program with the name takes the first one's place: the way out holds.
    await runOutside('--conversation', AGY)
    expect((await chat.start(AGY, { takeOver: true, person: true })).sessionId).toBe(AGY)
    expect(pty.has(AGY)).toBe(false)
    await chat.stop(AGY)
    expect(await refusalOf(() => chat.start(AGY, { takeOver: true }))).toBeInstanceOf(SessionOpenElsewhereError)
  }, 30_000)

  it('does not hold back the others, when it does not say which it is, and the person can be told', async () => {
    await runOutside()
    expect(await built.service.chat.mayBeOpenElsewhere(AGY)).toBe(true)
    await built.service.removeSession(AGY)
    expect(built.store.getSession(AGY)?.archived).toBe(true)
  }, 30_000)
})

describe('an agent a person runs by hand in one of Apiary\'s shell tabs', () => {
  it.each([
    ['Antigravity', AGY, () => `'${strayAgy()}' --conversation ${AGY}`],
    // A name of its own, as `ps` shows a real one.
    ['Claude', CLAUDE, () => `bash -c "exec -a claude sh -c 'sleep 60; true' --resume ${CLAUDE}"`],
  ] as const)('%s has its conversation open, and Apiary starts no second one', async (name, id, command) => {
    await runInShellTab(id, command())
    const conflict = await vi.waitFor(async () => must(await built.service.checkConflict(id), 'a conflict'), { timeout: 15_000, interval: 200 })
    outside.push(conflict.pid)
    const refusal = await refusalOf(() => built.service.chat.start(id, { takeOver: true }))
    expect(refusal).toMatchObject({ where: 'a shell tab in Apiary' })
    expect(errorMessage(refusal)).toContain(`${name} is already running this session in a shell tab in Apiary`)
    await expect(built.service.removeSession(id)).rejects.toThrow('in a shell tab in Apiary')
  }, 40_000)
})

describe('a conversation open in Apiary itself', () => {
  it.each(['chat', 'terminal'] as const)('is marked as running in a %s, whether its program says so or not', async (surface) => {
    if (surface === 'chat') await built.service.chat.start(AGY, { takeOver: false })
    else await built.service.resume(AGY)
    await built.service.refresh()
    expect([await isLive(AGY), await isLive(AGY_TOO)]).toEqual([true, false])
    expect(await built.service.checkConflict(AGY)).toBeNull()
  }, 30_000)
})
