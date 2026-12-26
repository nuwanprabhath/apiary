import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { createContinuity } from '../../../src/main/app/continuityContainer'
import { createDriving } from '../../../src/main/app/drivingContainer'
import { createSchedules } from '../../../src/main/app/scheduleContainer'
import type { Services } from '../../../src/main/app/servicesContainer'
import { workLogStore, writeRestartReason } from '../../../src/main/continuity/continuityFiles'
import type { SessionEvent } from '../../../src/main/driving/sessionDriver'
import { buildServices } from '../../fixtures/buildService'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { looksOften } from '../../fixtures/looksOften'
import { makeSession } from '../../fixtures/makeSession'

/**
 * A session a claude outside Apiary has open: the real services and the real process scan, against a
 * process named `claude` that is not below this one, with the session file Claude Code keeps for it.
 */
const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const S = asSessionId('11111111-1111-4111-8111-111111111111')

let home: string
let workdir: string
let configRoot: string
let built: Services
let driver: ReturnType<typeof createDriving>
let events: SessionEvent[]
let outside: number | null = null
let savedRoot: string | undefined

/** The file Claude Code keeps for the outside process, as 2.1.354 writes it. */
function doing(status: 'idle' | 'busy'): void {
  const file = { pid: outside, sessionId: S, cwd: workdir, startedAt: Date.now(), kind: 'interactive', entrypoint: 'claude-vscode', status }
  writeFileSync(join(configRoot, 'sessions', `${String(outside)}.json`), JSON.stringify(file))
}

/** Starts it from a shell that leaves at once, so it belongs to init, as VS Code's belongs to VS Code. */
function openOutside(status: 'idle' | 'busy'): void {
  const bin = join(home, 'outside', 'claude')
  mkdirSync(join(home, 'outside'), { recursive: true })
  writeFileSync(bin, '#!/usr/bin/env node\nsetTimeout(() => {}, 120_000)\n', { mode: 0o755 })
  outside = Number(execFileSync('/bin/sh', ['-c', '"$0" >/dev/null 2>&1 & echo $!', bin], { encoding: 'utf8' }).trim())
  mkdirSync(join(configRoot, 'sessions'), { recursive: true })
  doing(status)
}

beforeEach(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-elsewhere-')))
  workdir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-elsework-')))
  configRoot = join(home, '.claude')
  mkdirSync(join(configRoot, 'projects'), { recursive: true })
  savedRoot = process.env.APIARY_CONFIG_ROOT
  process.env.APIARY_CONFIG_ROOT = configRoot
  built = buildServices({
    configRoot, dbPath: join(home, 'apiary.db'), claudeBin: FAKE, homeDir: home, accountsOutside: { exec: async () => '', platform: 'linux' },
  })
  makeSession(join(configRoot, 'projects'), '-w', { sessionId: S, cwd: workdir, title: 'Existing work' })
  await built.service.refresh()
  await built.service.importSessions([S], [])
  driver = looksOften(createDriving({
    store: built.store, chat: built.service.chat, git: built.git, catalog: built.catalog,
    tabMover: { recentFirst: () => [] }, virtualContents: { list: () => [] }, sendPrompt: (ptyId, text) => built.service.sendPrompt(ptyId, text),
    turns: {
      tracker: { current: () => ({}) }, configRoots: built.configRoots, backgroundTasks: built.backgroundTasks, transcript: (id) => built.service.transcript(id),
    },
  }))
  events = []
  driver.onEvent((e) => events.push(e))
})
afterEach(async () => {
  driver.dispose()
  await built.service.dispose()
  if (outside !== null) { try { process.kill(outside, 'SIGKILL') } catch { /* already gone */ } }
  outside = null
  if (savedRoot === undefined) delete process.env.APIARY_CONFIG_ROOT
  else process.env.APIARY_CONFIG_ROOT = savedRoot
  rmSync(home, { recursive: true, force: true })
  rmSync(workdir, { recursive: true, force: true })
})

const nothingStarted = (): void => {
  expect(built.service.chat.runningStates()).toEqual([])
  expect([...built.service.pty.tuiProcesses().keys()]).toEqual([])
}
const transcriptOf = (id: string): string => {
  const projects = join(configRoot, 'projects')
  const dir = readdirSync(projects).find((d) => existsSync(join(projects, d, `${id}.jsonl`)))
  return dir === undefined ? '' : readFileSync(join(projects, dir, `${id}.jsonl`), 'utf8')
}

describe('a session open in a program Apiary does not own', () => {
  it.each(['idle', 'busy'] as const)('gets no message and no second claude while it is %s there', async (status) => {
    openOutside(status)
    expect(await driver.send(S, 'hello')).toEqual({ elsewhere: { where: 'VS Code', status } })
    nothingStarted()
    expect(await built.service.checkConflict(S)).toEqual({ sessionId: S, pid: outside })
  }, 30_000)

  it('is sent to again once it is closed there, though its file was left behind', async () => {
    openOutside('idle')
    const pid = outside ?? 0
    process.kill(pid, 'SIGKILL')
    await vi.waitFor(() => { expect(() => process.kill(pid, 0)).toThrow() })
    expect(await driver.send(S, 'hello')).toBe('sent')
  }, 30_000)

  it('with fork the message goes to a new session, and the original is untouched', async () => {
    openOutside('busy')
    const before = transcriptOf(S)
    const fork = await driver.sendToFork(S, 'carry on here')
    expect(fork).not.toBe(S)
    await vi.waitFor(() => { expect(events).toMatchObject([{ kind: 'turn-ended', sessionId: fork, text: 'You said: [From Regent] carry on here' }]) }, { timeout: CLAUDE_ANSWERS_MS })
    expect(transcriptOf(fork)).toContain('carry on here')
    expect(transcriptOf(S)).toBe(before)
    expect(built.service.chat.state(S)).toBeNull()
  }, 60_000)

  it('a scheduled message is not sent, and its notice says why', async () => {
    openOutside('idle')
    const { service } = createSchedules({
      paths: { userData: home, scheduledMessagesFile: join(home, 'scheduled.json'), configRoot }, os: null, store: built.store, accounts: built.accounts,
      chat: built.service.chat, service: built.service, model: undefined, isRestricted: () => false,
    })
    const message = await service.set({ id: null, sessionId: S, text: 'continue', at: Date.now() + 60_000 })
    await service.sendNow(message.id)
    expect(service.state(S)).toMatchObject({ messages: [], notices: [{ ok: false, detail: expect.stringContaining('Claude is already running this session in VS Code') as string }] })
    nothingStarted()
    service.dispose()
  }, 30_000)

  it.each(['terminal', 'chat'] as const)('an interrupted %s is not resumed beside it after an update', async (kind) => {
    openOutside('idle')
    const paths = { workLogFile: join(home, 'work.json'), restartReasonFile: join(home, 'reason.json') }
    workLogStore(paths.workLogFile).save({ log: { takenAt: Date.now(), entries: [{ id: S, kind, residentId: null, midTurn: true, tasks: [], question: null, jobs: [] }] } })
    writeRestartReason(paths.restartReasonFile, { reason: 'update', from: '1', to: '2', at: Date.now() })
    const sendPrompt = vi.fn(async () => {})
    const continuity = createContinuity({
      paths: paths as never, version: '2', settings: { get: () => ({ updateResumeInterrupted: true, updateResumeAfterCrash: true }) } as never,
      service: built.service, store: built.store, terminals: { sendPrompt }, backgroundTasks: async () => [], tracker: { current: () => ({}) },
      knowledge: { liveJobs: async () => [], lastKnownJobs: () => [] }, residents: () => ({ inFlight: () => [] }) as never,
    })
    const decision = await continuity.resumeInterrupted({ crashed: false })
    continuity.stop()
    expect(decision.resume.map((e) => e.id)).toEqual([S])
    expect(sendPrompt).not.toHaveBeenCalled()
    nothingStarted()
  }, 30_000)

  it('a watched one reports the end of the turn it runs there, with its last answer', async () => {
    openOutside('busy')
    driver.watch(S)
    await vi.waitFor(() => { expect(driver.stateOf(S).status).toBe('working') }, { timeout: 10_000 })
    doing('idle')
    await vi.waitFor(() => { expect(events).toHaveLength(1) }, { timeout: 15_000 })
    expect(events[0]).toMatchObject({ kind: 'turn-ended', sessionId: S, interrupted: false, backgroundTasks: 0 })
    expect(events[0]?.kind === 'turn-ended' && events[0].text).not.toBe('')
  }, 40_000)
})
