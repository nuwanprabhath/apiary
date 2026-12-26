import { must } from './support/must'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { log } from '../../src/main/log/logger'
import { ChatManager } from '../../src/main/chat/chatManager'
import { ChatService, type ChatServiceDeps } from '../../src/main/chat/chatService'
import { WindowAttachments, type SendTarget } from '../../src/main/windows/windowAttachments'
import type { ChatLifecycle, ChatPermissionMode, ChatPush, ChatState } from '@shared/domain/chat'
import { asAccountId, asPtyId, asSessionId, type ProviderId } from '@shared/domain/ids'
import { capabilitiesOf, PROVIDERS } from '@shared/providers'
import { stubAccounts, WORK } from '../fixtures/launchAccounts'
import { runningNow, runs } from '../fixtures/running'
import { SessionOpenElsewhereError } from '../../src/main/chat/openElsewhere'
import type { ClaudeOneShot, OneShotRequest } from '../../src/main/claude/claudeOneShot'
import { claudeChatOf } from '../fixtures/claudeChatOf'
import { claudeAdapterStub } from '../fixtures/claudeAdapterStub'
import { chatStartMode } from '../../src/main/chat/startMode'
import { ConversationSync } from '../../src/main/providers/conversationSync'
import type { ProviderAdapter, RunningSession } from '../../src/main/providers/types'

const A = asSessionId('11111111-1111-4111-8111-111111111111')
const B = asSessionId('22222222-2222-4222-8222-222222222222')

/** A `claude` that starts and stays up until the test ends it with `exit()`. */
function liveChild(): { spawn: (file: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => never; exit: (code?: number) => void; envs: NodeJS.ProcessEnv[]; argv: string[][] } {
  const emitters: EventEmitter[] = []
  const envs: NodeJS.ProcessEnv[] = []
  const argv: string[][] = []
  const spawn = (_file: string, args: string[], options: { env?: NodeJS.ProcessEnv }): never => {
    envs.push(options.env ?? {})
    argv.push(args)
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      pid: 4242, kill: vi.fn(() => true),
    })
    emitters.push(child)
    return child as never
  }
  return { spawn, envs, argv, exit: (code = 0) => { for (const c of emitters) c.emit('exit', code, null) } }
}

interface Window extends SendTarget { got: { channel: string; push: ChatPush; state: Partial<ChatState> & Pick<ChatState, 'sessionId'> }[] }

function setup(overrides: Partial<ChatServiceDeps> = {}) {
  const child = liveChild()
  const accounts = stubAccounts()
  const windows = new Map<number, Window>()
  const open = (id: number): Window => {
    const w: Window = {
      got: [],
      isDestroyed: () => false,
      send(channel: string, arg?: unknown) {
        const push = arg as ChatPush
        this.got.push({ channel, push, state: push.kind === 'full' ? push.state : { sessionId: push.sessionId, ...push.changes } })
      },
    }
    windows.set(id, w)
    return w
  }
  const attachments = new WindowAttachments((id) => windows.get(id) ?? null)
  const announced: ChatLifecycle[] = []
  const chats = new ChatManager({
    chatOf: claudeChatOf({ claudeBin: () => 'claude', accounts, spawn: child.spawn }),
    accounts,
    onChange: (state) => { service.onChanged(state) },
  })
  const pty = {
    has: vi.fn((_id: string) => false), killAndWait: vi.fn(async () => {}), screen: vi.fn(() => ''), lastOutputAt: vi.fn(() => 0), startedAt: vi.fn(() => 0),
    providerOf: vi.fn((): ProviderId | null => null),
    tuiProcesses: vi.fn(() => new Map()),
  }
  const sessionAccountsChanged = vi.fn()
  const store = { getSession: vi.fn(() => null), setImported: vi.fn() }
  const resolver = {
    requireSession: vi.fn(() => ({ cwd: dir, filePath: join(dir, 'x.jsonl') })),
    requireFolder: vi.fn((path: string) => { if (path !== dir) throw new Error(`Unknown project: ${path}`); return path }),
    isKnownWorktree: vi.fn(() => false),
  }
  const resume = vi.fn(async () => {})
  const respawn = vi.fn(async () => {})
  const running = vi.fn(async (): Promise<readonly RunningSession[] | null> => [])
  const continues = vi.fn()
  const activityChanged = vi.fn()
  const prepare = vi.fn((_cwd: string, _key: string): Promise<{ mcpConfigPath: string; playbooks: boolean } | null> => Promise.resolve(null))
  const claudeAdapter = claudeAdapterStub()
  const deps = {
    playbooks: { prepare },
    providers: { capabilities: capabilitiesOf, ofSession: () => claudeAdapter, get: () => claudeAdapter, requireEnabled: () => {}, state: () => ({ providers: [] }), defaultModel: () => null, defaultMode: () => null },
    conversations: { requireFree: async () => {}, terminalSession: () => null },
    scan: async () => {},
    launchPolicy: () => Promise.resolve(null),
    chats, pty, resolver, store, attachments, activityChanged, accounts, sessionAccountsChanged,
    announce: (c: ChatLifecycle) => { announced.push(c) },
    terminals: { resume, respawn, refuseResume: async () => {} },
    running: { look: async () => runningNow(await running()) }, continues,
    transcripts: { runningBackgroundTasks: async () => 0 },
    terminalsOn: () => [],
    ...overrides,
  } as unknown as ChatServiceDeps
  const service = new ChatService(deps)
  return {
    service, chats, open, attachments, announced, child, pty, store, resolver, resume, respawn, running, continues, activityChanged,
    accounts, sessionAccountsChanged, prepare,
  }
}

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-chatsvc-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('ChatService delivery', () => {
  it('sends a chat only to the windows that attached its session', async () => {
    const { service, open } = setup()
    const shown = open(1)
    const other = open(2)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    expect(shown.got.length).toBeGreaterThan(0)
    expect(shown.got.every((g) => g.channel === 'apiary:chat-changed' && g.state.sessionId === A)).toBe(true)
    expect(other.got).toEqual([])
  })

  it('a window still on the session a /clear left follows the chat onto the new one', async () => {
    const { service, open, chats } = setup()
    const stale = open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    stale.got.length = 0
    service.onChanged({ ...chats.state(A)!, sessionId: B, previousSessionId: A })
    expect(stale.got.map((g) => g.state.sessionId)).toEqual([B])
  })

  it('announces a start, a move and an end to every window, once each, not every state', async () => {
    const { service, announced, chats, child } = setup()
    await service.start(A, { takeOver: false })
    const state = chats.state(A)!
    service.onChanged({ ...state, status: 'busy' })
    service.onChanged({ ...state, status: 'idle' })
    expect(announced).toEqual([{ sessionId: A, previousSessionId: null, running: true }])
    service.onChanged({ ...state, sessionId: B, previousSessionId: A })
    service.onChanged({ ...state, sessionId: B, previousSessionId: A, status: 'busy' })
    expect(announced.at(-1)).toEqual({ sessionId: B, previousSessionId: A, running: true })
    expect(announced).toHaveLength(2)
    child.exit()
    await vi.waitFor(() => { expect(announced.at(-1)).toEqual({ sessionId: A, previousSessionId: null, running: false }) })
  })

  it('tells the sidebar once per change of activity, not for each streamed state', async () => {
    const { service, chats, activityChanged } = setup()
    await service.start(A, { takeOver: false })
    const state = chats.state(A)!
    activityChanged.mockClear()
    service.onChanged({ ...state, status: 'busy' })
    service.onChanged({ ...state, status: 'busy' })
    service.onChanged({ ...state, status: 'idle' })
    expect(activityChanged).toHaveBeenCalledTimes(2)
  })
})

describe('ChatService lifecycle on stop (B21)', () => {
  const ended = (announced: ChatLifecycle[]): ChatLifecycle[] => announced.filter((a) => !a.running)
  /** Lets the replies that were in flight when the process ended settle (they resolve in microtasks). */
  const settle = async (): Promise<void> => {
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
  }

  it('announces running:false exactly once when a chat is stopped and the process then exits', async () => {
    const { service, announced, child } = setup()
    await service.start(A, { takeOver: false })
    const stopped = service.stop(A)
    child.exit()
    await stopped
    // Late replies to requests that were in flight when the process ended (`initialize`) settle after
    // the exit; once the sweep has forgotten the chat nothing remembers it was already announced.
    await settle()
    expect(ended(announced)).toEqual([{ sessionId: A, previousSessionId: null, running: false }])
  })

  it('a chat started again on the same session announces its own end', async () => {
    const { service, announced, child } = setup()
    for (let run = 0; run < 2; run += 1) {
      await service.start(A, { takeOver: false })
      const stopped = service.stop(A)
      child.exit()
      await stopped
    }
    expect(announced.map((a) => a.running)).toEqual([true, false, true, false])
  })

  it('never emits a state after the one that says the process exited', async () => {
    const { service, chats, child } = setup()
    const states: ChatState[] = []
    await service.start(A, { takeOver: false })
    const spy = vi.spyOn(service, 'onChanged').mockImplementation((s) => { states.push(s) })
    const stopped = service.stop(A)
    child.exit()
    await stopped
    await settle()
    expect(states.filter((s) => s.status === 'exited')).toHaveLength(1)
    expect(states.at(-1)?.status).toBe('exited')
    spy.mockRestore()
    expect(chats.state(A)?.status).toBe('exited')
  })
})

describe('ChatService pushes', () => {
  it('sends the first push whole, then only what changed since the one before', async () => {
    const { service, open, chats } = setup()
    const shown = open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    shown.got.length = 0
    const state = chats.state(A)!
    service.onChanged({ ...state, seq: 50 })
    service.onChanged({ ...state, seq: 51, permissionMode: 'plan' })
    const streaming = { text: 'x', thinking: false, thinkingSince: null, thinkingTokens: null }
    service.onChanged({ ...state, seq: 52, permissionMode: 'plan', streaming })
    expect(shown.got.map((g) => g.push)).toEqual([
      { kind: 'delta', sessionId: A, previousSessionId: null, base: expect.any(Number) as number, seq: 50, changes: {} },
      { kind: 'delta', sessionId: A, previousSessionId: null, base: 50, seq: 51, changes: { permissionMode: 'plan' } },
      { kind: 'delta', sessionId: A, previousSessionId: null, base: 51, seq: 52, changes: { streaming } },
    ])
  })

  it('sends a window that attaches mid-stream the whole state as its first push, while the window already there gets the delta', async () => {
    // A second view of one chat (another window, or a remote copy over a slow link) used to get only
    // deltas onto a state it never had, and refetched it so long as the stream outran the round trip.
    const { service, open, chats } = setup()
    const first = open(1)
    const second = open(2)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    const state = chats.state(A)!
    service.onChanged({ ...state, seq: 50 })
    first.got.length = 0
    service.attach(2, A)
    service.onChanged({ ...state, seq: 51, permissionMode: 'plan' })
    service.onChanged({ ...state, seq: 52, permissionMode: 'plan', model: 'opus' })
    expect(first.got.map((g) => g.push.kind)).toEqual(['delta', 'delta'])
    expect(second.got.map((g) => g.push)).toEqual([
      { kind: 'full', state: { ...state, seq: 51, permissionMode: 'plan' } },
      { kind: 'delta', sessionId: A, previousSessionId: null, base: 51, seq: 52, changes: { model: 'opus' } },
    ])
  })

  it('sends the whole state next to a window that attaches again because its copy fell behind', async () => {
    const { service, open, chats } = setup()
    const shown = open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    const state = chats.state(A)!
    service.onChanged({ ...state, seq: 50 })
    shown.got.length = 0
    service.attach(1, A)
    service.onChanged({ ...state, seq: 51, model: 'opus' })
    service.onChanged({ ...state, seq: 52, model: 'sonnet' })
    expect(shown.got.map((g) => g.push.kind)).toEqual(['full', 'delta'])
  })

  it('answers chatState with the state last pushed, so a window that fetches mid-stream can apply the next delta', async () => {
    const { service, chats } = setup()
    await service.start(A, { takeOver: false })
    const state = chats.state(A)!
    service.onChanged({ ...state, seq: 50 })
    // Newer states coalesce in the session until the next push; a fetch must not land between them.
    expect(service.state(A)?.seq).toBe(50)
  })

  it('sends the first push of a session, a /clear move and an exit whole', async () => {
    const { service, open, chats, child } = setup()
    const shown = open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    expect(must(shown.got[0]).push.kind).toBe('full')
    shown.got.length = 0
    service.onChanged({ ...chats.state(A)!, sessionId: B, previousSessionId: A })
    expect(shown.got.map((g) => g.push.kind)).toEqual(['full'])
    service.attach(1, B)
    child.exit()
    await vi.waitFor(() => { expect(shown.got.at(-1)?.push.kind).toBe('full') })
    expect(shown.got.at(-1)?.state).toMatchObject({ status: 'exited' })
  })

  it('forgets what it pushed when the chat is swept, so a new run starts with a whole state', async () => {
    const { service, open, child } = setup()
    const shown = open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    child.exit()
    await vi.waitFor(() => { expect(shown.got.at(-1)?.state.status).toBe('exited') })
    service.detach(1, A)
    expect(service.state(A)).toBeNull()
    shown.got.length = 0
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    expect(must(shown.got[0]).push.kind).toBe('full')
  })
})

describe('ChatService pruning (ledger B12)', () => {
  it('forgets an exited chat nobody shows', async () => {
    const { service, chats, child } = setup()
    await service.start(A, { takeOver: false })
    child.exit()
    await vi.waitFor(() => { expect(service.state(A)).toBeNull() })
    expect(chats.exitedStates()).toEqual([])
  })

  it('keeps an exited chat available to the window showing it, and forgets it when that window lets go', async () => {
    const { service, open, child } = setup()
    const shown = open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    child.exit()
    await vi.waitFor(() => { expect(shown.got.at(-1)?.state.status).toBe('exited') })
    // A reload of that window asks again: the last state is still there.
    expect(service.state(A)?.status).toBe('exited')
    service.detach(1, A)
    expect(service.state(A)).toBeNull()
  })

  it('a window that closes counts as letting go', async () => {
    const { service, open, child } = setup()
    open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    child.exit()
    await vi.waitFor(() => { expect(service.state(A)?.status).toBe('exited') })
    service.detachWindow(1)
    expect(service.state(A)).toBeNull()
  })

  it('a running chat is never forgotten, whoever lets go', async () => {
    const { service, open } = setup()
    open(1)
    service.attach(1, A)
    await service.start(A, { takeOver: false })
    service.detach(1, A)
    expect(service.state(A)?.status).not.toBe('exited')
  })
})

describe('ChatService.start', () => {
  it('refuses a session running in its terminal unless the caller takes it over', async () => {
    const { service, pty } = setup()
    pty.has.mockReturnValue(true)
    await expect(service.start(A, { takeOver: false })).rejects.toThrow('running in its terminal')
    expect(pty.killAndWait).not.toHaveBeenCalled()
    await service.start(A, { takeOver: true })
    expect(pty.killAndWait).toHaveBeenCalledWith(A)
  })

  it('takes over a terminal started as a new session, whose pty id is not the session id', async () => {
    // A new session's terminal keeps its `new:…` pty id; only Claude's pid file says which session it
    // is on. Left running beside the chat, it was a second claude on the session, and a rename in
    // Apiary typed `/rename` into its stale history.
    const { service, pty } = setup({ terminalsOn: (id) => (id === A ? ['new:f2117735'] : []) })
    await expect(service.start(A, { takeOver: false })).rejects.toThrow('running in its terminal')
    expect(pty.killAndWait).not.toHaveBeenCalled()
    await service.start(A, { takeOver: true })
    expect(pty.killAndWait).toHaveBeenCalledWith('new:f2117735')
  })

  it('reads a new-session terminal as busy when it is mid-turn', async () => {
    const { service, pty } = setup({ terminalsOn: (id) => (id === A ? ['new:f2117735'] : []) })
    pty.screen.mockReturnValue('✻ Thinking… (esc to interrupt)')
    pty.lastOutputAt.mockReturnValue(Date.now())
    expect((await service.terminalBusy(A)).busy).toBe(true)
    expect(pty.screen).toHaveBeenCalledWith('new:f2117735')
  })

  it('reads a terminal by its own agent\'s screen, so Claude\'s question in agy\'s text is only text', async () => {
    const { service, pty } = setup({ terminalsOn: (id) => (id === A ? ['new:f2117735'] : []) })
    pty.screen.mockReturnValue([' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'].join('\n'))
    expect((await service.terminalBusy(A)).busy).toBe(true)
    pty.providerOf.mockReturnValue('antigravity')
    expect((await service.terminalBusy(A)).busy).toBe(false)
  })

  it('says so when the session folder is gone', async () => {
    const { service, resolver } = setup()
    resolver.requireSession.mockReturnValue({ cwd: join(dir, 'gone'), filePath: '' })
    await expect(service.start(A, { takeOver: false })).rejects.toThrow('no longer exists')
  })

  it('leaves the terminal running when the folder is gone, so taking over costs nothing', async () => {
    const { service, pty, resolver } = setup({ terminalsOn: (id) => (id === A ? ['new:f2117735'] : []) })
    resolver.requireSession.mockReturnValue({ cwd: join(dir, 'gone'), filePath: '' })
    await expect(service.start(A, { takeOver: true })).rejects.toThrow('no longer exists')
    expect(pty.killAndWait).not.toHaveBeenCalled()
  })

  it('returns the chat already running instead of starting a second', async () => {
    const { service } = setup()
    const first = await service.start(A, { takeOver: false })
    const again = await service.start(A, { takeOver: true })
    expect(again.sessionId).toBe(first.sessionId)
  })
})

describe('ChatService and a session open in a program Apiary does not own', () => {
  const vsCode = (pid = 900): readonly RunningSession[] => [runs(A, { pid, where: 'VS Code', status: 'idle' })]

  it('refuses to start a chat, saying where it runs, and stops nothing', async () => {
    const { service, running, pty, child } = setup({ terminalsOn: () => ['t1'] })
    running.mockResolvedValue(vsCode())
    const refusal = await service.start(A, { takeOver: true }).catch((e: unknown) => e)
    expect(refusal).toBeInstanceOf(SessionOpenElsewhereError)
    expect(refusal).toMatchObject({ where: 'VS Code', status: 'idle' })
    expect(pty.killAndWait).not.toHaveBeenCalled()
    expect(child.argv).toEqual([])
  })

  it('refuses to resume it in a terminal too, unless told to open it anyway', async () => {
    const { service, running, resume } = setup()
    running.mockResolvedValue(vsCode())
    await expect(service.resumeInTerminal(A)).rejects.toThrow('Claude is already running this session in VS Code')
    expect(resume).not.toHaveBeenCalled()
    await service.resumeInTerminal(A, null, true)
    expect(resume).toHaveBeenCalledWith(A, null)
  })

  it('once the person opened it anyway their messages go through, but not another\'s, and not beside a new outside claude', async () => {
    const { service, running } = setup()
    running.mockResolvedValue(vsCode())
    await service.resumeInTerminal(A, null, true)
    await expect(service.start(A, { takeOver: true })).rejects.toThrow(SessionOpenElsewhereError)
    running.mockResolvedValue(vsCode(901))
    await expect(service.start(A, { takeOver: true, person: true })).rejects.toThrow(SessionOpenElsewhereError)
    running.mockResolvedValue(vsCode())
    expect((await service.start(A, { takeOver: true, person: true })).status).toBe('idle')
  })

  it('takes the person\'s own terminal to a chat whatever else has the session: it adds no program', async () => {
    // One that only has the name, and a new pid each time, is not among those the person agreed to.
    const { service, running, pty } = setup({ terminalsOn: () => ['t1'] })
    running.mockResolvedValue(vsCode(902))
    await expect(service.start(A, { takeOver: true })).rejects.toThrow(SessionOpenElsewhereError)
    await service.start(A, { takeOver: true, person: true })
    expect(pty.killAndWait).toHaveBeenCalledWith('t1')
  })

  it('starts when nobody can tell, and the log says that it was not known', async () => {
    const info = vi.spyOn(log, 'info')
    const { service, running } = setup()
    running.mockResolvedValue(null)
    expect((await service.start(A, { takeOver: false })).status).toBe('idle')
    expect(info).toHaveBeenCalledWith('live-sessions', expect.stringContaining('without knowing'), { provider: 'claude', sessionId: A })
  })

  it('names it as the conflict', async () => {
    const { service, running } = setup()
    running.mockResolvedValue(vsCode())
    expect(await service.checkConflict(A)).toEqual({ sessionId: A, pid: 900 })
  })

  it('moving Apiary\'s own process from chat to terminal adds none, so it is not refused', async () => {
    const { service, running, chats, resume } = setup()
    await service.start(A, { takeOver: false })
    running.mockResolvedValue(vsCode())
    vi.spyOn(chats, 'stop').mockResolvedValue()
    await service.resumeInTerminal(A)
    expect(resume).toHaveBeenCalledWith(A, null)
  })

  it('starts a chat on a fork whatever has the original open, under its account and restrictions', async () => {
    const policy = { disallowedTools: ['Edit'], env: {}, settingsFile: '/s.json' }
    const { service, running, child, accounts, continues } = setup({ launchPolicy: async (id) => (id === A ? policy : null) })
    running.mockResolvedValue(vsCode())
    accounts.setAccountOf(A, WORK)
    const { sessionId } = await service.startFork(A)
    expect(sessionId).not.toBe(A)
    const command = child.argv[0]?.join(' ') ?? ''
    expect(command).toContain(`--resume ${A} --fork-session --session-id ${sessionId}`)
    expect(command).toContain('--settings')
    expect(accounts.accountOf(sessionId)).toBe(WORK)
    expect(continues).toHaveBeenCalledWith(A, sessionId)
  })
})

describe('ChatService and the terminal', () => {
  it('stops a running chat before the session opens in a terminal, and is no conflict', async () => {
    const { service, chats, resume, running } = setup()
    await service.start(A, { takeOver: false })
    running.mockClear()
    expect(await service.checkConflict(A)).toBeNull()
    expect(running).not.toHaveBeenCalled()
    const stop = vi.spyOn(chats, 'stop').mockResolvedValue()
    await service.resumeInTerminal(A)
    expect(stop).toHaveBeenCalledWith(A)
    expect(resume).toHaveBeenCalledWith(A, null)
  })

  it('leaves the chat running when the folder is gone, so opening a terminal costs nothing', async () => {
    const { service, chats, resume, resolver } = setup()
    await service.start(A, { takeOver: false })
    const stop = vi.spyOn(chats, 'stop').mockResolvedValue()
    resolver.requireSession.mockReturnValue({ cwd: join(dir, 'gone'), filePath: '' })
    await expect(service.resumeInTerminal(A)).rejects.toThrow('no longer exists')
    expect(stop).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
  })

  it('the chat counts as restarting while it stops for a terminal, and no longer once the terminal has it', async () => {
    const { service, chats, resume } = setup()
    await service.start(A, { takeOver: false })
    const seen: boolean[] = []
    vi.spyOn(chats, 'stop').mockImplementation(async () => { seen.push(service.isRestarting(A)) })
    resume.mockImplementation(async () => { seen.push(service.isRestarting(A)) })
    await service.resumeInTerminal(A)
    expect(seen).toEqual([true, false])
    expect(service.isRestarting(A)).toBe(false)
  })

  it('a restart that fails after the stop says the chat exited, so what waits on its end is told', async () => {
    let fail = false
    const { service, chats, child } = setup({ launchPolicy: () => (fail ? Promise.reject(new Error('guard file cannot be written')) : Promise.resolve(null)) })
    await service.start(A, { takeOver: false })
    vi.spyOn(chats, 'stop').mockImplementation(async () => { child.exit() })
    const heard: ChatState[] = []
    service.onState((s) => { heard.push(s) })
    fail = true
    await expect(service.switchAccount(A, WORK)).rejects.toThrow('guard file cannot be written')
    expect(heard.at(-1)).toMatchObject({ sessionId: A, status: 'exited', error: 'guard file cannot be written' })
    expect(service.isRestarting(A)).toBe(false)
  })

  it('switching a running chat stops it and starts it with the new env', async () => {
    const { service, chats, child, accounts, sessionAccountsChanged } = setup()
    await service.start(A, { takeOver: false, model: 'opus', permissionMode: 'plan' })
    expect(must(child.envs[0]).CLAUDE_CONFIG_DIR).toBeUndefined()
    vi.spyOn(chats, 'stop').mockImplementation(async () => { child.exit() })

    await service.switchAccount(A, WORK)

    expect(accounts.stored.get(A)).toBe(WORK)
    expect(child.envs).toHaveLength(2)
    expect(must(child.envs[1]).CLAUDE_CONFIG_DIR).toBe('/accounts/work')
    expect(chats.has(A)).toBe(true)
    expect(chats.launchOf(A)).toMatchObject({ account: WORK, opts: { model: 'opus', permissionMode: 'plan' } })
    expect(sessionAccountsChanged).toHaveBeenCalledTimes(1)
  })

  it('a chat, a new chat and an account switch restart each ask for the playbook flags, after the old process is gone', async () => {
    const { service, chats, child, prepare } = setup()
    prepare.mockResolvedValue({ mcpConfigPath: '/u/playbooks/sessions/a.json', playbooks: true })
    await service.start(A, { takeOver: false })
    expect(prepare).toHaveBeenLastCalledWith(dir, A)
    expect(must(child.argv[0]).join(' ')).toContain("--mcp-config '/u/playbooks/sessions/a.json'")
    vi.spyOn(chats, 'stop').mockImplementation(async () => { child.exit() })
    prepare.mockResolvedValue({ mcpConfigPath: '/u/playbooks/sessions/b.json', playbooks: true })
    await service.switchAccount(A, WORK)
    expect(must(child.argv[1]).join(' ')).toContain("--mcp-config '/u/playbooks/sessions/b.json'")
    expect(chats.launchOf(A)?.opts.extra).toEqual({ mcpConfigPath: '/u/playbooks/sessions/b.json', playbooks: true })
    prepare.mockResolvedValue(null)
    const fresh = await service.startNew(dir)
    expect(prepare).toHaveBeenLastCalledWith(dir, fresh.sessionId)
    expect(must(child.argv[2]).join(' ')).not.toContain('--mcp-config')
  })

  it('reloading a chat starts a new claude with the model and mode it had, under the same account', async () => {
    const { service, chats, child } = setup()
    await service.start(A, { takeOver: false, model: 'opus', permissionMode: 'plan' })
    vi.spyOn(chats, 'stop').mockImplementation(async () => { child.exit() })
    expect(await service.reload(A, null)).toBe('chat')
    expect(child.envs).toHaveLength(2)
    expect(chats.has(A)).toBe(true)
    expect(chats.launchOf(A)).toMatchObject({ opts: { model: 'opus', permissionMode: 'plan' } })
  })

  it('reloading a chat on a model or effort claude cannot be started with leaves the conversation its own', async () => {
    const { service, chats, child } = setup()
    await service.start(A, { takeOver: false })
    const live = chats.state(A)!
    const state = vi.spyOn(chats, 'state').mockReturnValue({ ...live, model: 'us.anthropic.claude-opus-5-5-v1:0', effort: 'ultra' })
    vi.spyOn(chats, 'stop').mockImplementation(async () => { child.exit(); state.mockRestore() })
    expect(await service.reload(A, null)).toBe('chat')
    expect(must(child.argv[1]).join(' ')).not.toMatch(/--model|--effort/)
  })

  it('refuses to reload a chat mid-reply, which would cut the turn short', async () => {
    const { service, child } = setup()
    await service.start(A, { takeOver: false })
    service.send(A, 'hello')
    await expect(service.reload(A, null)).rejects.toThrow('still replying')
    expect(child.envs).toHaveLength(1)
  })

  it('reloading a terminal respawns it under the pty its tab shows, unless it is mid-turn', async () => {
    const pending = 'new:33333333-3333-4333-8333-333333333333'
    const { service, pty, respawn } = setup({ terminalsOn: (id) => (id === A ? [pending] : []) })
    expect(await service.reload(A, null)).toBe('none')
    pty.has.mockImplementation((id: string) => id === pending)
    expect(await service.reload(A, asPtyId(pending))).toBe('terminal')
    expect(respawn).toHaveBeenCalledWith(A, pending)
    pty.screen.mockReturnValue('✻ Thinking… (esc to interrupt)')
    pty.lastOutputAt.mockReturnValue(Date.now())
    await expect(service.reload(A, asPtyId(pending))).rejects.toThrow('still working')
    expect(respawn).toHaveBeenCalledTimes(1)
  })

  it('switching an idle session with no process only stores it', async () => {
    const { service, child, accounts, resume, respawn, sessionAccountsChanged } = setup()
    await service.switchAccount(A, WORK)
    expect(accounts.stored.get(A)).toBe(WORK)
    expect(child.envs).toHaveLength(0)
    expect(respawn).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
    expect(sessionAccountsChanged).toHaveBeenCalledTimes(1)
  })

  it('switching a session running in a terminal respawns that terminal', async () => {
    const { service, pty, respawn } = setup()
    pty.has.mockReturnValue(true)
    await service.switchAccount(A, WORK)
    expect(respawn).toHaveBeenCalledWith(A, null)
  })

  it('switching respawns a terminal started from "+" under its own pty id, which is not the session id', async () => {
    const pending = 'new:33333333-3333-4333-8333-333333333333'
    const { service, respawn } = setup({ terminalsOn: (id) => (id === A ? [pending] : []) })
    await service.switchAccount(A, WORK)
    expect(respawn.mock.calls).toEqual([[A, pending]])
  })

  it('a chat starts under its session\'s account, and that account is in use while it runs', async () => {
    const { service, accounts, child } = setup()
    accounts.stored.set(A, WORK)
    await service.start(A, { takeOver: false })
    expect(must(child.envs[0]).CLAUDE_CONFIG_DIR).toBe('/accounts/work')
    expect(service.accountInUse(WORK)).toBe(true)
    expect(service.liveSessionAccounts()).toEqual({ [A]: WORK })
  })

  it('adopts a session a chat moved onto once its file is in the store, and only once', async () => {
    const { service, chats, store } = setup()
    await service.start(A, { takeOver: false })
    service.onChanged({ ...chats.state(A)!, sessionId: B, previousSessionId: A })
    service.adoptSessions()
    expect(store.setImported).not.toHaveBeenCalled() // not scanned yet
    store.getSession.mockReturnValue({} as never)
    service.adoptSessions()
    service.onChanged({ ...chats.state(A)!, sessionId: B, previousSessionId: A })
    service.adoptSessions()
    expect(store.setImported).toHaveBeenCalledTimes(1)
    expect(store.setImported).toHaveBeenCalledWith([B], true)
  })
})

describe('ChatService side questions (/btw)', () => {
  const answered = (result: string, isError = false): string => JSON.stringify({ type: 'result', is_error: isError, result })

  function withAside(reply: string) {
    const run = vi.fn(async (_req: OneShotRequest) => reply)
    const made = setup({ aside: () => ({ run }) as unknown as ClaudeOneShot })
    return { ...made, run }
  }

  it('is asked in the session as a fork, under the session\'s account, and answers with Claude\'s words', async () => {
    const { service, run, accounts } = withAside(answered('  BLUE-HERON  '))
    accounts.setAccountOf(A, WORK)
    expect(await service.answerAside(A, ' what is the codename? ')).toBe('BLUE-HERON')
    const req = must(run.mock.calls[0])[0]
    expect(req.resume).toBe(A)
    expect(req.env).toEqual(accounts.launchEnv(WORK))
    expect(req.prompt).toMatch(/side question \(\/btw\)[\s\S]*Side question: what is the codename\?$/)
  })

  it('a follow-up carries the thread\'s newest exchanges, which the session does not hold', async () => {
    const { service, run } = withAside(answered('ok'))
    const earlier = Array.from({ length: 8 }, (_, i) => ({ question: `q${String(i)}`, answer: `a${String(i)}` }))
    await service.answerAside(A, 'and the other one?', earlier)
    const prompt = must(run.mock.calls[0])[0].prompt
    expect(prompt).toContain('Earlier in this side thread')
    expect(prompt).not.toContain('Side question: q1\n')
    expect(prompt).toMatch(/Side question: q2\nYour answer: a2[\s\S]*Side question: q7\nYour answer: a7[\s\S]*Side question: and the other one\?$/)
  })

  it('uses the model the session\'s chat is running, and claude\'s default with no chat', async () => {
    const { service, run, chats } = withAside(answered('ok'))
    await service.answerAside(A, 'q')
    expect(must(run.mock.calls[0])[0].model).toBeUndefined()
    await service.start(A, { takeOver: false })
    chats.setModel(A, 'opus')
    vi.spyOn(chats, 'state').mockReturnValue({ ...chats.state(A)!, model: 'claude-opus-5-5' })
    await service.answerAside(A, 'q')
    expect(must(run.mock.calls[1])[0].model).toBe('claude-opus-5-5')
  })

  it('leaves a running chat as it was: nothing is sent to it', async () => {
    const { service, chats } = withAside(answered('ok'))
    await service.start(A, { takeOver: false })
    const before = chats.state(A)
    await service.answerAside(A, 'a side thing')
    expect(chats.state(A)?.queued).toEqual(before?.queued)
    expect(chats.state(A)?.status).toBe(before?.status)
  })

  it('refuses an empty or oversized question, and says so when Claude gives no answer', async () => {
    const { service, run } = withAside(answered('boom', true))
    await expect(service.answerAside(A, '   ')).rejects.toThrow(/question/)
    await expect(service.answerAside(A, 'x'.repeat(4001))).rejects.toThrow(/at most/)
    expect(run).not.toHaveBeenCalled()
    await expect(service.answerAside(A, 'q')).rejects.toThrow(/did not answer/)
  })
})

describe('ChatService.startNew and onState', () => {
  it('startNew refuses a folder main does not know', async () => {
    const { service, child } = setup()
    await expect(service.startNew('/not/a/project')).rejects.toThrow('Unknown project')
    expect(child.argv).toEqual([])
  })

  it('startNew starts under the default account with --session-id, and a restart resumes it', async () => {
    const { service, child } = setup({ accounts: stubAccounts(WORK) })
    const state = await service.startNew(dir)
    expect(child.argv[0]?.join(' ')).toContain(`--session-id ${state.sessionId}`)
    expect(child.envs[0]).toMatchObject({ CLAUDE_CONFIG_DIR: '/accounts/work' })
    const switching = service.switchAccount(state.sessionId, asAccountId('other'))
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    child.exit(143)
    await switching
    expect(child.argv[1]?.join(' ')).toContain(`--resume ${state.sessionId}`)
    expect(child.argv[1]?.join(' ')).not.toContain('--session-id')
  })

  it('onState hears every state onChanged pushes', async () => {
    const { service, chats } = setup()
    const heard: ChatState[] = []
    const off = service.onState((s) => { heard.push(s) })
    await service.start(A, { takeOver: false })
    const before = heard.length
    expect(before).toBeGreaterThan(0)
    service.onChanged({ ...must(chats.state(A)), status: 'busy' })
    expect(heard).toHaveLength(before + 1)
    off()
    service.onChanged({ ...must(chats.state(A)), status: 'idle' })
    expect(heard).toHaveLength(before + 1)
  })
})

describe('a conversation a new terminal may be on', () => {
  it('a chat does not open on an unmatched terminal\'s candidate', async () => {
    // What the program lists cannot be read, so any conversation unknown at the start may be its own.
    const adapter = {
      id: 'antigravity', capabilities: PROVIDERS.antigravity.capabilities, accounts: null, chat: { create: null },
      conversations: { list: async () => { throw new Error('unreadable') }, load: async () => [] },
    } as unknown as ProviderAdapter
    const registry = { capabilities: capabilitiesOf, all: () => [adapter], isEnabled: () => true, ofSession: () => adapter, get: () => adapter, requireEnabled: () => {}, state: () => ({ providers: [] }) }
    const conversations = new ConversationSync({
      registry, journalOf: () => null,
      rows: { get: () => ({ cwd: dir, lastActiveAtMs: 0 }), of: () => [] },
      engine: { of: () => null, update: () => {} },
      surfaces: { chat: () => false, madeByChat: () => false, terminal: () => false, opening: () => false, alive: () => true },
      added: async () => {}, now: () => 0, realFolder: (cwd) => cwd,
    })
    const { service, child } = setup({ providers: registry as unknown as ChatServiceDeps['providers'], conversations })
    conversations.terminalStarting(asPtyId('new:a'), dir, 'antigravity')
    await expect(service.start(A, { takeOver: true })).rejects.toThrow('may be open in the Antigravity terminal')
    expect(child.argv).toEqual([])
  })
})

describe('the mode a Claude chat starts in', () => {
  const started = async (chosen: string | null, picked?: ChatPermissionMode): Promise<string> => {
    const adapter = { ...claudeAdapterStub(), ownStartMode: (cwd: string) => chatStartMode(dir, cwd) }
    const providers = { capabilities: capabilitiesOf, ofSession: () => adapter, get: () => adapter, requireEnabled: () => {}, state: () => ({ providers: [] }), defaultModel: () => null, defaultMode: () => chosen }
    const { service, child } = setup({ providers: providers as unknown as ChatServiceDeps['providers'] })
    await service.startNew(dir, picked === undefined ? {} : { permissionMode: picked })
    return /--permission-mode (\S+)/.exec(must(child.argv[0]).join(' '))?.[1] ?? 'its own'
  }

  it('is the one picked, else the one chosen in Settings, else Claude Code\'s own setting, else Auto', async () => {
    expect(await started(null)).toBe('auto')
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }))
    expect(await started(null)).toBe('its own')
    expect(await started('plan')).toBe('plan')
    expect(await started('plan', 'manual')).toBe('manual')
  })
})

describe('a new chat\'s model', () => {
  const withDefault = (model: string | null): Partial<ChatServiceDeps> => {
    const adapter = claudeAdapterStub()
    const providers = { capabilities: capabilitiesOf, ofSession: () => adapter, get: () => adapter, requireEnabled: () => {}, state: () => ({ providers: [] }), defaultModel: () => model, defaultMode: () => null }
    return { providers: providers as unknown as ChatServiceDeps['providers'] }
  }
  const command = (args: string[] | undefined, sessionId: string): string => must(args).join(' ').replace(sessionId, 'ID')

  it('with no default, starts claude with the arguments it always did', async () => {
    const { service, child } = setup(withDefault(null))
    const { sessionId } = await service.startNew(dir)
    const run = command(child.argv[0], sessionId)
    expect(run.slice(run.indexOf('exec '))).toBe(
      "exec 'claude' --output-format stream-json --verbose --input-format stream-json --include-partial-messages"
      + ' --replay-user-messages --permission-prompt-tool stdio --permission-mode auto --session-id ID',
    )
  })

  it.each([
    ['the person\'s default', 'opus', {}, "--model 'opus'"],
    ['the model picked for this chat over the default', 'opus', { model: 'haiku' }, "--model 'haiku'"],
  ])('is %s', async (_name, fallback, opts, flag) => {
    const { service, child } = setup(withDefault(fallback))
    await service.startNew(dir, opts)
    expect(must(child.argv[0]).join(' ')).toContain(flag)
  })

  it('is left to claude when the default is one it does not offer', async () => {
    const { service, child } = setup(withDefault('gemini-3-pro'))
    await service.startNew(dir)
    expect(must(child.argv[0]).join(' ')).not.toContain('--model')
  })

  it('is not put on a session that already exists', async () => {
    const { service, child } = setup(withDefault('opus'))
    await service.start(A, { takeOver: false })
    expect(must(child.argv[0]).join(' ')).not.toContain('--model')
  })
})
