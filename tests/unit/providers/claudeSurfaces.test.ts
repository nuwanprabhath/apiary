/**
 * The services Claude's adapter went behind, driven by a second provider: one conversation has one
 * live surface, what a provider cannot do is refused before anything is ended, and nothing of
 * Claude's reaches it. The registry, the conversation sync, the chat manager and both services are
 * the real ones; the provider, the ptys and the store are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHAT_MODELS, emptyChatState } from '@shared/domain/chat'
import { PROVIDER_IDS, asPtyId, asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { ChatManager } from '../../../src/main/chat/chatManager'
import { ChatService, type ChatServiceDeps } from '../../../src/main/chat/chatService'
import { WorktreeResolver } from '../../../src/main/git/worktreeResolver'
import { ConversationSync } from '../../../src/main/providers/conversationSync'
import { ProviderRegistry } from '../../../src/main/providers/registry'
import type { ChatEngine, ChatRequest, ProviderAdapter } from '../../../src/main/providers/types'
import type { PtyManager, SpawnOptions } from '../../../src/main/pty/ptyManager'
import type { LaunchPolicy } from '../../../src/main/pty/resumeCommand'
import { SessionResolver } from '../../../src/main/sessions/sessionResolver'
import type { SessionStore } from '../../../src/main/store/sessionStore'
import { TerminalService } from '../../../src/main/terminals/terminalService'
import { stubAccounts } from '../../fixtures/launchAccounts'

const SID = asSessionId('11111111-1111-4111-8111-111111111111')
const MADE = asSessionId('22222222-2222-4222-8222-222222222222')
const NEW_TERMINAL = asPtyId('new:matched')
const POLICY = { disallowedTools: ['Bash'] } as unknown as LaunchPolicy

let dir = ''
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-surfaces-'))) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function engineFor(sessionId: SessionId, stopped: SessionId[]): ChatEngine & { sent: string[] } {
  let running = true
  const sent: string[] = []
  return {
    sessionId, sent, pid: null,
    get running() { return running },
    get current() { return { ...emptyChatState(sessionId, 'antigravity'), status: running ? 'idle' as const : 'exited' as const } },
    send: (text) => { sent.push(text) },
    stop: async () => { running = false; stopped.push(sessionId) },
  } as ChatEngine & { sent: string[] }
}

interface World { policy?: LaunchPolicy; heldElsewhere?: boolean; rowFrom?: 'scan'; defaultModel?: string }

function world(over: World = {}) {
  const requests: Array<Omit<ChatRequest, 'sessionId' | 'fresh' | 'forkOf'>> = []
  const engines: Array<ReturnType<typeof engineFor>> = []
  const stopped: SessionId[] = []
  const engine = (id: SessionId) => {
    const made = engineFor(id, stopped)
    engines.push(made)
    return made
  }
  const antigravity = {
    id: 'antigravity', capabilities: PROVIDER_CAPABILITIES.antigravity, accounts: null,
    chat: {
      open: (request: ChatRequest) => { requests.push(request); return engine(request.sessionId) },
      create: async (request: Omit<ChatRequest, 'sessionId' | 'fresh' | 'forkOf'>) => { requests.push(request); return engine(MADE) },
    },
    launch: {
      terminal: () => ({ command: { bin: 'agy', flags: [], positional: [] }, env: {} }),
      heldElsewhere: async () => over.heldElsewhere === true,
    },
    conversations: { list: async () => [{ sessionId: SID, cwd: dir, title: null, updatedAtMs: 2000 }], load: async () => [] },
  } as unknown as ProviderAdapter
  const adapters = Object.fromEntries(PROVIDER_IDS.map((id) => [id, id === 'antigravity' ? antigravity : { id }])) as Record<ProviderId, ProviderAdapter>
  const providers = new ProviderRegistry({
    adapters,
    settings: () => ({ claudeBin: null, providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: true, binary: null, defaultModel: over.defaultModel ?? null } }, defaultProvider: 'claude' }),
    selectable: new Set(PROVIDER_IDS),
    providerOf: () => 'antigravity',
    changed: () => {},
  })

  const running = new Set<string>()
  const killed: string[] = []
  const spawned: SpawnOptions[] = []
  const pty = {
    has: (id: string) => running.has(id),
    tuiProcesses: () => new Map([...running].map((id) => [id, { pid: 1, accountId: null }])),
    spawn: (options: SpawnOptions) => { spawned.push(options); running.add(options.id) },
    killAndWait: async (id: string) => { killed.push(id); running.delete(id); return 'exited' as const },
    sizeOf: () => ({ cols: 80, rows: 24 }),
  } as unknown as PtyManager

  const rows = new Set<SessionId>(over.rowFrom === 'scan' ? [] : [SID])
  const imported: string[] = []
  const store = {
    getSession: (id: SessionId) => (rows.has(id) ? { sessionId: id, cwd: dir, title: 't' } : null),
    getProject: () => null, setAutoImport: () => {}, syncProject: () => {}, isRepoRootOfWorktree: () => false,
    setImported: (ids: string[]) => { imported.push(...ids) },
  } as unknown as SessionStore

  const conversations = new ConversationSync({
    registry: providers,
    journalOf: () => null,
    rows: { get: () => ({ cwd: dir, lastActiveAtMs: 0 }), of: () => [] },
    engine: { of: () => null, update: () => {} },
    surfaces: { chat: () => false, madeByChat: () => false, terminal: () => false, opening: () => false, alive: (id) => running.has(id) },
    added: async () => {},
    now: () => 1000,
    realFolder: (cwd) => cwd,
  })
  const prepare = vi.fn(async () => ({ mcpConfigPath: '/playbooks.json', playbooks: true }))
  const launchPolicy = async () => over.policy ?? null
  const chats: ChatManager = new ChatManager({ chatOf: (id) => providers.get(id).chat, accounts: stubAccounts(), onChange: () => {} })
  const terminals: TerminalService = new TerminalService({
    pty, store, resolver: new SessionResolver({ store, pty }), accounts: stubAccounts(), homeDir: dir, providers, conversations, launchPolicy,
    worktrees: new WorktreeResolver({ exec: async () => { throw new Error('not a git repository') } }),
    playbooks: { prepare }, startChat: (cwd, provider) => chat.startIn(cwd, provider),
    chatOpening: (id) => chat.isOpening(id),
  })
  const chat: ChatService = new ChatService({
    chats, pty, store, providers, conversations, terminals, launchPolicy, playbooks: { prepare },
    resolver: { requireSession: () => ({ cwd: dir }), requireFolder: (path: string) => path, isKnownWorktree: () => false },
    accounts: stubAccounts(), terminalsOn: () => [], elsewhere: async () => null, configRoot: dir,
    scan: async () => { if (over.rowFrom === 'scan') rows.add(MADE) },
    attachments: { to: () => [] }, announce: () => {}, activityChanged: () => {},
  } as unknown as ChatServiceDeps)

  /** A terminal started from "+", whose conversation was then found to be `SID`. */
  const matchedTerminal = async (): Promise<void> => {
    conversations.terminalStarting(NEW_TERMINAL, dir, 'antigravity')
    running.add(NEW_TERMINAL)
    await conversations.settle(NEW_TERMINAL)
    expect(conversations.terminalSession(NEW_TERMINAL)).toBe(SID)
  }
  return { providers, chat, chats, terminals, requests, engines, running, killed, spawned, prepare, imported, matchedTerminal, stopped }
}

describe('one conversation, one surface, whoever the provider', () => {
  it('a chat is not opened over a new terminal matched to the session without being asked to take over', async () => {
    const { chat, matchedTerminal, killed, requests } = world()
    await matchedTerminal()
    await expect(chat.start(SID, { takeOver: false })).rejects.toThrow('running in its terminal')
    expect([killed, requests]).toEqual([[], []])
  })

  it('opening a chat ends the matched new terminal', async () => {
    const { chat, matchedTerminal, killed, requests } = world()
    await matchedTerminal()
    await chat.start(SID, { takeOver: true })
    expect(killed).toEqual([NEW_TERMINAL])
    expect(requests).toHaveLength(1)
  })

  it('opening a terminal ends the matched new terminal', async () => {
    const { terminals, matchedTerminal, killed, spawned } = world()
    await matchedTerminal()
    await terminals.resume(SID)
    expect(killed).toEqual([NEW_TERMINAL])
    expect(spawned[0]).toMatchObject({ id: SID, provider: 'antigravity' })
  })

  it('opening a terminal ends the chat', async () => {
    const { chat, stopped, spawned } = world()
    await chat.start(SID, { takeOver: false })
    await chat.resumeInTerminal(SID)
    expect(stopped).toEqual([SID])
    expect(spawned).toHaveLength(1)
  })

  it.each([
    ['restrictions it cannot enforce', { policy: POLICY }, 'cannot be held'],
    ['a program Apiary did not start', { heldElsewhere: true }, 'outside Apiary'],
  ])('a start refused for %s ends nothing', async (_name, over, message) => {
    const { chat, terminals, matchedTerminal, killed, requests, spawned } = world(over)
    await matchedTerminal()
    await expect(chat.start(SID, { takeOver: true })).rejects.toThrow(message)
    await expect(terminals.resume(SID)).rejects.toThrow(message)
    expect([killed, requests, spawned]).toEqual([[], [], []])
  })

  it('a terminal that cannot start leaves the chat running', async () => {
    const over: World = {}
    const { chat, chats, stopped } = world(over)
    await chat.start(SID, { takeOver: false })
    over.heldElsewhere = true
    await expect(chat.resumeInTerminal(SID)).rejects.toThrow('outside Apiary')
    expect(stopped).toEqual([])
    expect(chats.has(SID)).toBe(true)
  })
})

describe('a provider that picks its own ids', () => {
  it('has its row imported and its id answered when startIn returns, with no playbooks and no account', async () => {
    const { chat, chats, imported, prepare, requests } = world({ rowFrom: 'scan' })
    const info = await chat.startIn(dir, 'antigravity')
    expect(info).toMatchObject({ cwd: dir, provider: 'antigravity', sessionId: MADE })
    expect(imported).toEqual([MADE])
    expect(chats.has(MADE)).toBe(true)
    expect(requests[0]).toMatchObject({ account: null, extra: null })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('is not sent another provider\'s model, and is sent any other', async () => {
    const { chat, requests } = world()
    await chat.startNew(dir, { provider: 'antigravity', model: CHAT_MODELS[1]?.value })
    await chat.startNew(dir, { provider: 'antigravity', model: 'some-model-of-its-own' })
    expect(requests.map((r) => r.options.model)).toEqual([undefined, 'some-model-of-its-own'])
  })

  it('starts a new chat in its default model, and leaves an existing one its own', async () => {
    const { chat, requests } = world({ defaultModel: 'gemini-3-pro' })
    await chat.startNew(dir, { provider: 'antigravity' })
    await chat.start(SID, { takeOver: false })
    expect(requests.map((r) => r.options.model)).toEqual(['gemini-3-pro', undefined])
  })

  it('starts a chat without a default it no longer offers', async () => {
    const { providers, chat, requests } = world({ defaultModel: 'gemini-2-gone' })
    providers.report('antigravity', { models: [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '', efforts: [] }] })
    await chat.startNew(dir, { provider: 'antigravity' })
    expect(requests.map((r) => r.options.model)).toEqual([undefined])
  })

  it('refuses an investigation it cannot restrict, before anything is made', async () => {
    const { chat, requests } = world()
    await expect(chat.startNew(dir, { provider: 'antigravity', investigate: true })).rejects.toThrow('cannot run an investigation')
    expect(requests).toEqual([])
  })
})

describe('what a provider cannot do', () => {
  it.each([
    ['/btw what now', 'has no side questions'],
    ['/login', 'has no /login'],
    ['/mcp', 'has no MCP card'],
  ])('%s is refused in a sentence and not sent', async (text, message) => {
    const { chat, engines } = world()
    await chat.start(SID, { takeOver: false })
    expect(() => { chat.send(SID, text) }).toThrow(`Antigravity ${message}`)
    expect(engines[0]?.sent).toEqual([])
  })

  it('refuses a side question and the MCP card asked for directly', async () => {
    const { chat } = world()
    await chat.start(SID, { takeOver: false })
    await expect(chat.answerAside(SID, 'what now')).rejects.toThrow('has no side questions')
    await expect(chat.mcp(SID, { kind: 'list' } as never)).rejects.toThrow('has no MCP card')
  })

  it('starts its terminal with no playbooks and no account', async () => {
    const { terminals, prepare, spawned } = world()
    await terminals.newSessionInFolder(dir, { provider: 'antigravity' })
    expect(prepare).not.toHaveBeenCalled()
    expect(spawned[0]).toMatchObject({ provider: 'antigravity' })
    expect(spawned[0]).not.toHaveProperty('account')
  })
})
