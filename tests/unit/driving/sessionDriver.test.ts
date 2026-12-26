import { describe, it, expect, vi } from 'vitest'
import { emptyChatState, type ChatPermissionRequest, type ChatState } from '@shared/domain/chat'
import type { WorktreeCreateRequest } from '@shared/domain/git'
import { asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import { SessionOpenElsewhereError } from '../../../src/main/chat/openElsewhere'
import { SessionDriver, type FolderSource, type SessionEvent } from '../../../src/main/driving/sessionDriver'
import { TURN_POLL_MS, type TurnStatus } from '../../../src/main/driving/terminalTurns'

const S = asSessionId('11111111-1111-4111-8111-111111111111')
const NEW = asSessionId('33333333-3333-4333-8333-333333333333')
const MOVED = asSessionId('22222222-2222-4222-8222-222222222222')
const REPO: FolderSource = { path: '/secret/place/repo', name: 'repo', branch: 'main', isRepo: true, worktreeOf: null }

const asked = (id: string): ChatPermissionRequest => ({ requestId: id, toolName: 'Bash', description: '', input: {}, canAlwaysAllow: false })
const assistantSaying = (text: string): ChatState['live'][number] => ({
  uuid: text, role: 'assistant', timestampMs: null, isSidechain: false, blocks: [{ type: 'text', text }],
})

function setup(opts: {
  known?: SessionId[]; terminalBusy?: () => boolean
  provider?: ProviderId; off?: boolean; screen?: string
} = {}) {
  let now = 1_000_000
  const sleepers: { at: number; resolve: () => void }[] = []
  const known = new Set<SessionId>(opts.known ?? [S])
  const states = new Map<SessionId, ChatState>()
  const listeners = new Set<(s: ChatState) => void>()
  const chat = {
    state: vi.fn((id: SessionId) => states.get(id) ?? null),
    start: vi.fn(async (id: SessionId) => { const state = { ...emptyChatState(id), status: 'idle' as const }; states.set(id, state); return state }),
    startIn: vi.fn(),
    startNew: vi.fn(async () => { known.add(NEW);const state = { ...emptyChatState(NEW), status: 'idle' as const }; states.set(NEW, state); return state }),
    startFork: vi.fn(async (_parent: SessionId) => { known.add(NEW); const state = { ...emptyChatState(NEW), status: 'idle' as const }; states.set(NEW, state); return state }),
    send: vi.fn(), interrupt: vi.fn(), respond: vi.fn(),
    terminalBusy: vi.fn(async () => ({ busy: opts.terminalBusy?.() ?? false, backgroundTasks: 0 })),
    onState: vi.fn((l: (s: ChatState) => void) => { listeners.add(l); return () => { listeners.delete(l) } }),
  }
  const typeIntoTerminal = vi.fn(async (_id: SessionId, _text: string) => {})
  const deps = {
    chat, typeIntoTerminal,
    session: (id: SessionId) => (known.has(id) ? { title: `title ${id.slice(0, 2)}` } : null),
    folders: () => [REPO],
    createWorktree: vi.fn(async (_p: string, _r: WorktreeCreateRequest) => '/secret/place/repo-wt'),
    describeFolder: (path: string, repoName: string): FolderSource => ({ path, name: 'repo-wt', branch: null, isRepo: true, worktreeOf: repoName }),
    openSession: vi.fn(), refresh: vi.fn(async () => {}), nudged: vi.fn(), sent: vi.fn(), setTitle: vi.fn(),
    now: () => now,
    sleep: (ms: number) => new Promise<void>((resolve) => { sleepers.push({ at: now + ms, resolve }) }),
    providerOf: () => opts.provider ?? 'claude',
    requireEnabled: () => { if (opts.off === true) throw new Error('Antigravity is switched off in Settings → Antigravity') },
    ...(opts.screen === undefined ? {} : { terminalScreen: () => opts.screen ?? null }),
  }
  const status = new Map<SessionId, TurnStatus>()
  const ticks: (() => void)[] = []
  const driver = new SessionDriver({
    ...deps, every: (fn) => { ticks.push(fn); return () => {} },
    terminalTurns: { statuses: async () => status, endedTurn: async () => ({ text: 'y'.repeat(7000), backgroundTasks: 2, interrupted: false }) },
  })
  /** A look at the terminals with the session's claude in this state. */
  const looks = async (id: SessionId, s: TurnStatus): Promise<void> => { status.set(id, s); for (const t of ticks) t(); await advance(TURN_POLL_MS) }
  const events: SessionEvent[] = []
  driver.onEvent((e) => events.push(e))
  const flush = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  const advance = async (ms: number): Promise<void> => {
    now += ms
    for (const s of sleepers.splice(0).filter((x) => x.at <= now || (sleepers.push(x), false))) s.resolve()
    await flush()
  }
  const push = (id: SessionId, patch: Partial<ChatState>): void => {
    const next = { ...(states.get(id) ?? emptyChatState(id)), ...patch }
    states.set(id, next)
    for (const l of [...listeners]) l(next)
  }
  return { driver, chat, deps, typeIntoTerminal, events, push, advance, flush, known, states, looks }
}

describe('SessionDriver', () => {
  it('lists folders by an opaque id and never a path', () => {
    const { driver } = setup()
    const [folder] = driver.folders()
    expect(folder?.id).toMatch(/^[0-9a-f]{12}$/)
    expect(JSON.stringify(driver.folders())).not.toContain('/secret')
  })

  it('sends into a running chat and opens its tab', async () => {
    const { driver, chat, deps, push } = setup()
    push(S, { status: 'idle' })
    expect(await driver.send(S, 'hello')).toBe('sent')
    expect(chat.send).toHaveBeenCalledWith(S, '[From Regent] hello')
    expect(chat.start).not.toHaveBeenCalled()
    expect(deps.openSession).toHaveBeenCalledWith(S)
    expect(deps.nudged).toHaveBeenCalledWith(S)
  })

  it('says queued for a busy chat and blocked, naming the question, behind a permission request or a form', async () => {
    const { driver, chat, push } = setup()
    push(S, { status: 'busy' })
    expect(await driver.send(S, 'hello')).toBe('queued')
    push(S, { status: 'busy', permissions: [asked('r1')] })
    expect(await driver.send(S, 'again')).toEqual({ blocked: 'permission to use Bash' })
    push(S, { status: 'busy', permissions: [], elicitations: [{ requestId: 'e1', serverName: 'apiary', message: 'Check the details', fields: [] }] })
    expect(await driver.send(S, 'form')).toEqual({ blocked: 'Check the details (form from apiary)' })
    expect(chat.send).toHaveBeenCalledTimes(3)
  })

  it('labels what Regent sends once, even when the text claims the label already', async () => {
    const { driver, chat } = setup()
    await driver.send(S, '[From Regent] hi')
    expect(chat.send).toHaveBeenCalledWith(S, '[From Regent] [From Regent?] hi')
  })

  it('starts the chat of a closed session, then sends', async () => {
    const { driver, chat } = setup()
    expect(await driver.send(S, 'hello')).toBe('sent')
    expect(chat.start).toHaveBeenCalledWith(S, { takeOver: true })
    expect(chat.send).toHaveBeenCalledWith(S, '[From Regent] hello')
  })

  it('types into a busy terminal at once, as the chat box does, and claude takes it when its turn ends', async () => {
    const { driver, chat, typeIntoTerminal, events, deps } = setup({ terminalBusy: () => true })
    expect(await driver.send(S, 'later')).toBe('typed')
    expect(typeIntoTerminal).toHaveBeenCalledWith(S, '[From Regent] later')
    expect(chat.start).not.toHaveBeenCalled()
    expect(chat.send).not.toHaveBeenCalled()
    expect(deps.openSession).toHaveBeenCalledWith(S)
    expect(events).toEqual([])
  })

  it('sends nothing to a session open elsewhere, and says where and what it is doing', async () => {
    const { driver, chat, deps, typeIntoTerminal } = setup()
    chat.start.mockRejectedValueOnce(new SessionOpenElsewhereError('claude', { where: 'VS Code', status: 'busy' }))
    expect(await driver.send(S, 'hello')).toEqual({ elsewhere: { where: 'VS Code', status: 'busy' } })
    expect(chat.send).not.toHaveBeenCalled()
    expect(typeIntoTerminal).not.toHaveBeenCalled()
    expect(deps.nudged).not.toHaveBeenCalled()
    expect(deps.openSession).not.toHaveBeenCalled()
  })

  it('sends to a fork: a new session, labelled, named after the original, watched and opened', async () => {
    const { driver, chat, deps } = setup()
    expect(await driver.sendToFork(S, 'hello')).toBe(NEW)
    expect(chat.startFork).toHaveBeenCalledWith(S)
    expect(chat.send).toHaveBeenCalledExactlyOnceWith(NEW, '[From Regent] hello')
    expect(deps.setTitle).toHaveBeenCalledWith(NEW, expect.stringContaining('title 11'))
    expect(deps.openSession).toHaveBeenCalledWith(NEW)
    expect(driver.watched()).toEqual([NEW])
  })

  it('a watched session in a terminal reports its turn end like a chat\'s, and says it is working until then', async () => {
    const { driver, events, looks } = setup()
    driver.watch(S)
    await looks(S, 'busy')
    expect(driver.stateOf(S).status).toBe('working')
    await looks(S, 'idle')
    await looks(S, 'idle')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'turn-ended', sessionId: S, title: 'title 11', backgroundTasks: 2, interrupted: false })
    expect(events[0]?.kind === 'turn-ended' && events[0].text.length).toBe(6000)
    expect(driver.stateOf(S).status).toBe('idle')
  })

  it('a chat that takes the session over reports its own turns only', async () => {
    const { driver, events, looks, push } = setup()
    driver.watch(S)
    await looks(S, 'busy')
    push(S, { status: 'busy' })
    await looks(S, 'idle')
    await looks(S, 'idle')
    expect(events).toEqual([])
    push(S, { status: 'idle', live: [assistantSaying('done')] })
    expect(events).toMatchObject([{ kind: 'turn-ended', text: 'done' }])
  })

  it('a message the terminal refuses is an error, not a message dropped later', async () => {
    const { driver, typeIntoTerminal } = setup({ terminalBusy: () => true })
    typeIntoTerminal.mockRejectedValueOnce(new Error('This session is not running.'))
    await expect(driver.send(S, 'later')).rejects.toThrow('This session is not running.')
  })

  it('an unknown session id is an error naming it', async () => {
    const { driver } = setup()
    await expect(driver.send(MOVED, 'x')).rejects.toThrow(MOVED)
    expect(() => { driver.watch(MOVED) }).toThrow(MOVED)
  })

  it('a watched chat going from busy to idle reports the turn\'s final text, cut at 6000', async () => {
    const { driver, events, push } = setup()
    driver.watch(S)
    push(S, { status: 'busy' })
    push(S, { status: 'idle', live: [assistantSaying('x'.repeat(7000))] })
    expect(events).toHaveLength(1)
    const event = events[0]
    expect(event?.kind === 'turn-ended' && event.text.length).toBe(6000)
    expect(event?.kind === 'turn-ended' && event.text.endsWith('…')).toBe(true)
    expect(event?.kind === 'turn-ended' && event.interrupted).toBe(false)
  })

  it('a turn the driver interrupted says so', () => {
    const { driver, chat, events, push } = setup()
    driver.watch(S)
    push(S, { status: 'busy' })
    driver.interrupt(S)
    expect(chat.interrupt).toHaveBeenCalledWith(S)
    push(S, { status: 'idle' })
    expect(events[0]).toMatchObject({ kind: 'turn-ended', interrupted: true, text: '' })
  })

  it('an unwatched session reports nothing', () => {
    const { driver, events, push } = setup()
    driver.watch(S)
    driver.unwatch(S)
    push(S, { status: 'busy' })
    push(S, { status: 'idle' })
    push(S, { status: 'exited', error: 'boom' })
    expect(events).toEqual([])
  })

  it('a permission request is reported once, and its going away only when the driver did not answer it', () => {
    const { driver, chat, events, push } = setup()
    driver.watch(S)
    push(S, { status: 'busy', permissions: [asked('a')] })
    push(S, { status: 'busy', permissions: [asked('a')] })
    expect(events.filter((e) => e.kind === 'permission')).toHaveLength(1)
    expect(driver.stateOf(S).status).toBe('waiting')
    driver.answer(S, 'a', { behavior: 'allow' })
    expect(chat.respond).toHaveBeenCalledWith(S, 'a', { behavior: 'allow' })
    push(S, { status: 'busy', permissions: [] })
    expect(events.some((e) => e.kind === 'permission-gone')).toBe(false)
    push(S, { status: 'busy', permissions: [asked('b')] })
    push(S, { status: 'busy', permissions: [] })
    expect(events.at(-1)).toEqual({ kind: 'permission-gone', sessionId: S, requestId: 'b' })
  })

  it.each([
    ['throws', () => { throw new Error('No single choice allows this once.') }, 'No single choice'],
    ['is left open', () => 'open', 'did not take'],
  ])('an answer that %s is an error, and the request is still news when it goes away', (_how, respond, why) => {
    const { driver, chat, events, push } = setup()
    driver.watch(S)
    push(S, { status: 'busy', permissions: [asked('a')] })
    chat.respond.mockImplementation(respond)
    expect(() => driver.answer(S, 'a', { behavior: 'allow' })).toThrow(why)
    push(S, { status: 'busy', permissions: [] })
    expect(events.at(-1)).toEqual({ kind: 'permission-gone', sessionId: S, requestId: 'a' })
  })

  it('Regent is told when the request it answers is no longer open', async () => {
    const { driver, chat, push } = setup()
    push(S, { status: 'busy', permissions: [asked('a')] })
    chat.respond.mockReturnValue('gone')
    await expect(driver.answerPrompt(S, { requestId: 'z', allow: true })).rejects.toThrow('no open request z')
  })

  it('a chat that exits reports stopped with its error', () => {
    const { driver, events, push } = setup()
    driver.watch(S)
    push(S, { status: 'exited', error: 'fell over' })
    expect(events).toEqual([{ kind: 'stopped', sessionId: S, title: 'title 11', reason: 'fell over' }])
    expect(driver.stateOf(S).status).toBe('stopped')
  })

  it('a watched session whose chat stopped is heard again once its chat starts', () => {
    const { driver, events, push } = setup()
    driver.watch(S)
    push(S, { status: 'busy' })
    push(S, { status: 'exited' })
    push(S, { status: 'idle' })
    push(S, { status: 'busy' })
    push(S, { status: 'idle', live: [assistantSaying('back')] })
    expect(events.map((e) => e.kind)).toEqual(['stopped', 'turn-ended'])
  })

  it('a chat that moves to a new session stays watched under the new id', () => {
    const { driver, events, push, known } = setup()
    known.add(MOVED)
    driver.watch(S)
    push(S, { status: 'busy' })
    push(MOVED, { status: 'busy', previousSessionId: S })
    expect(events).toEqual([{ kind: 'moved', sessionId: MOVED, from: S }])
    expect(driver.watched()).toEqual([MOVED])
    push(MOVED, { status: 'idle', previousSessionId: S })
    expect(events.at(-1)).toMatchObject({ kind: 'turn-ended', sessionId: MOVED })
  })

  it('starting a session in a new worktree creates it with the dialog\'s request and sends the first message', async () => {
    const { driver, chat, deps } = setup()
    const request: WorktreeCreateRequest = { name: 'feature', branch: { kind: 'new', branch: 'feature' } }
    const [folder] = driver.folders()
    const started = await driver.startSession(folder!.id, 'do it', request)
    expect(deps.createWorktree).toHaveBeenCalledWith('/secret/place/repo', request)
    expect(chat.startNew).toHaveBeenCalledWith('/secret/place/repo-wt')
    expect(chat.send).toHaveBeenCalledWith(NEW, '[From Regent] do it')
    expect(deps.nudged).toHaveBeenCalledWith(NEW)
    expect(started.sessionId).toBe(NEW)
    expect(started.folder).toMatchObject({ name: 'repo-wt', worktreeOf: 'repo' })
    expect(JSON.stringify(started)).not.toContain('/secret')
    expect(deps.openSession).toHaveBeenCalledWith(NEW)
  })

  it('a named provider\'s session starts through its own chat, and Claude\'s as before', async () => {
    const { driver, chat, known } = setup()
    const [folder] = driver.folders()
    await driver.startSession(folder!.id, 'as claude', undefined, { provider: 'claude' })
    expect(chat.startNew).toHaveBeenCalledWith('/secret/place/repo')
    expect(chat.startIn).not.toHaveBeenCalled()

    chat.startIn.mockImplementationOnce(async () => { known.add(NEW); return { sessionId: NEW } })
    await driver.startSession(folder!.id, 'as another', undefined, { provider: 'antigravity' })
    expect(chat.startIn).toHaveBeenCalledWith('/secret/place/repo', 'antigravity')
    expect(chat.startNew).toHaveBeenCalledTimes(1)
  })

  it('only Claude runs an investigation', async () => {
    const { driver, chat } = setup()
    const [folder] = driver.folders()
    await expect(driver.startSession(folder!.id, 'look', undefined, { provider: 'codex', investigate: true })).rejects.toThrow('Only Claude')
    expect(chat.startIn).not.toHaveBeenCalled()
  })

  it('a new session is watched from its first message, so a first turn that ends before the store knows it is still reported', async () => {
    const { driver, chat, events, push, known, advance } = setup()
    chat.startNew.mockImplementationOnce(async () => {
      const state = { ...emptyChatState(NEW), status: 'idle' as const }
      push(NEW, state)
      return state
    })
    const [folder] = driver.folders()
    const started = driver.startSession(folder!.id, 'quick one')
    await advance(0)
    push(NEW, { status: 'busy' })
    push(NEW, { status: 'idle', live: [assistantSaying('done already')] })
    known.add(NEW)
    await advance(1000)
    await started
    expect(events.find((e) => e.kind === 'turn-ended')).toMatchObject({ sessionId: NEW, text: 'done already' })
    expect(driver.watched()).toContain(NEW)
  })

  it('a new session given a title is named by it once the store knows it, and one without keeps its first message', async () => {
    const { driver, deps } = setup()
    const [folder] = driver.folders()
    await driver.startSession(folder!.id, 'a long first message', undefined, { title: 'Short name' })
    expect(deps.setTitle).toHaveBeenCalledWith(NEW, 'Short name')
    deps.setTitle.mockClear()
    await driver.startSession(folder!.id, 'another')
    expect(deps.setTitle).not.toHaveBeenCalled()
  })

  it('an unknown folder id is an error', async () => {
    const { driver } = setup()
    await expect(driver.startSession('deadbeef0000', 'x')).rejects.toThrow('deadbeef0000')
  })

  it('says how each message went, with Regent\'s own text and no label', async () => {
    const { driver, deps, chat, push } = setup()
    await driver.send(S, 'first')
    push(S, { status: 'busy' })
    await driver.send(S, 'second')
    expect(deps.sent.mock.calls).toEqual([[S, 'first', 'sent'], [S, 'second', 'queued']])
    deps.sent.mockClear()
    push(S, { status: 'exited' })
    chat.start.mockRejectedValueOnce(new SessionOpenElsewhereError('claude', { where: 'VS Code', status: 'busy' }))
    await driver.send(S, 'third')
    expect(deps.sent.mock.calls).toEqual([[S, 'third', { elsewhere: { where: 'VS Code', status: 'busy' } }]])
    deps.sent.mockClear()
    chat.start.mockRejectedValueOnce(new Error('claude is not installed'))
    await expect(driver.send(S, 'fourth')).rejects.toThrow('claude is not installed')
    expect(deps.sent.mock.calls).toEqual([[S, 'fourth', { failed: 'claude is not installed' }]])
  })

  it('says a new session\'s and a fork\'s first message went too, and nothing of an unknown session', async () => {
    const { driver, deps } = setup()
    const [folder] = driver.folders()
    await driver.startSession(folder!.id, 'build it')
    await driver.sendToFork(S, 'what is left?')
    expect(deps.sent.mock.calls).toEqual([[NEW, 'build it', 'sent'], [NEW, 'what is left?', 'sent']])
    deps.sent.mockClear()
    await expect(driver.send(MOVED, 'hello')).rejects.toThrow()
    expect(deps.sent).not.toHaveBeenCalled()
  })
})

describe('SessionDriver over another provider', () => {
  const PROMPT = ['Bash command', '  rm -rf build', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'].join('\n')

  it('refuses to message a session whose provider is off, by name, in a chat or a terminal', async () => {
    const { driver, chat, typeIntoTerminal, push } = setup({ provider: 'antigravity', off: true, terminalBusy: () => true })
    await expect(driver.send(S, 'hello')).rejects.toThrow('Antigravity is switched off')
    push(S, { status: 'idle' })
    await expect(driver.send(S, 'hello')).rejects.toThrow('Antigravity is switched off')
    expect(chat.send).not.toHaveBeenCalled()
    expect(typeIntoTerminal).not.toHaveBeenCalled()
  })

  it('reads a terminal’s prompt with its own provider’s screen profile', () => {
    expect(setup({ screen: PROMPT }).driver.waitingOn(S)).toContain('Do you want to proceed?')
    expect(setup({ screen: PROMPT, provider: 'codex' }).driver.waitingOn(S)).toBeNull()
  })

  it('starts a session of the named provider as a chat', async () => {
    const { driver, chat, known } = setup()
    chat.startIn.mockImplementation(async () => { known.add(NEW); return { sessionId: NEW } })
    const [folder] = driver.folders()
    expect((await driver.startSession(folder?.id ?? '', 'go', undefined, { provider: 'antigravity' })).sessionId).toBe(NEW)
    expect(chat.startIn).toHaveBeenCalledWith(REPO.path, 'antigravity')
  })
})
