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
import { CHAT_MODELS, emptyChatState, type ChatPermissionMode } from '@shared/domain/chat'
import { PROVIDER_IDS, asPtyId, asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { ProviderCapabilities } from '@shared/domain/provider'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { ChatManager } from '../../../src/main/chat/chatManager'
import { ChatService, type ChatServiceDeps } from '../../../src/main/chat/chatService'
import { WorktreeResolver } from '../../../src/main/git/worktreeResolver'
import { ConversationSync } from '../../../src/main/providers/conversationSync'
import { ProviderRegistry } from '../../../src/main/providers/registry'
import type { ChatEngine, ChatRequest, ChatSink, NewChatRequest, ProviderAdapter } from '../../../src/main/providers/types'
import type { PtyManager, SpawnOptions } from '../../../src/main/pty/ptyManager'
import type { LaunchPolicy } from '../../../src/main/pty/resumeCommand'
import { SessionResolver } from '../../../src/main/sessions/sessionResolver'
import type { SessionStore } from '../../../src/main/store/sessionStore'
import { TerminalService } from '../../../src/main/terminals/terminalService'
import { stubAccounts } from '../../fixtures/launchAccounts'
import { runningNow, runs } from '../../fixtures/running'

const SID = asSessionId('11111111-1111-4111-8111-111111111111')
const MADE = asSessionId('22222222-2222-4222-8222-222222222222')
const NEW_TERMINAL = asPtyId('new:matched')
const POLICY = { disallowedTools: ['Bash'] } as unknown as LaunchPolicy

let dir = ''
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-surfaces-'))) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function engineFor(sessionId: SessionId, stopped: SessionId[], gone: () => Promise<void>, exited: ChatSink['changed']): ChatEngine & { sent: string[]; modes: ChatPermissionMode[] } {
  let running = true
  const sent: string[] = []
  const modes: ChatPermissionMode[] = []
  return {
    sessionId, sent, modes, pid: null,
    get running() { return running },
    get current() { return { ...emptyChatState(sessionId, 'antigravity'), status: running ? 'idle' as const : 'exited' as const } },
    send: (text) => { sent.push(text) },
    setPermissionMode: (mode) => { modes.push(mode) },
    stop() {
      if (running) {
        running = false
        stopped.push(sessionId)
        exited(this.current)
      }
      return gone()
    },
  } as ChatEngine & { sent: string[]; modes: ChatPermissionMode[] }
}

interface World {
  /** Resolves once a chat's program that was stopped has gone. */
  gone?: Promise<void>
  capabilities?: ProviderCapabilities; policy?: LaunchPolicy; outside?: boolean; rowFrom?: 'scan'; defaultModel?: string; defaultMode?: ChatPermissionMode
}

function world(over: World = {}) {
  const requests: Array<Omit<NewChatRequest, 'onNamed'>> = []
  const engines: Array<ReturnType<typeof engineFor>> = []
  const stopped: SessionId[] = []
  const engine = (id: SessionId, sink: ChatSink) => {
    const made = engineFor(id, stopped, () => over.gone ?? Promise.resolve(), (state) => { sink.changed(state) })
    engines.push(made)
    return made
  }
  const antigravity = {
    id: 'antigravity', capabilities: over.capabilities ?? PROVIDERS.antigravity.capabilities, accounts: null,
    chat: {
      open: (request: ChatRequest, sink: ChatSink) => { requests.push(request); return engine(request.sessionId, sink) },
      create: async (request: NewChatRequest, sink: ChatSink) => { requests.push(request); request.onNamed?.(MADE); return engine(MADE, sink) },
    },
    launch: {
      namesSession: false,
      newSession: () => null,
      terminal: () => ({ command: { bin: 'agy', flags: [], positional: [] }, env: {} }),
    },
    conversations: { list: async () => [{ sessionId: SID, cwd: dir, title: null, updatedAtMs: 2000 }], load: async () => [] },
  } as unknown as ProviderAdapter
  const adapters = Object.fromEntries(PROVIDER_IDS.map((id) => [id, id === 'antigravity' ? antigravity : { id }])) as Record<ProviderId, ProviderAdapter>
  const providers = new ProviderRegistry({
    adapters,
    settings: () => ({
      providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: true, binary: null, defaultModel: over.defaultModel ?? null } }, defaultProvider: 'claude',
      providerOptions: over.defaultMode === undefined ? {} : { antigravity: { defaultMode: over.defaultMode } },
    }),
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
    playbooks: { prepare }, startChat: (cwd, provider) => chat.startIn(cwd, provider), forkChat: async (parent) => (await chat.startFork(parent)).sessionId,
    chatOpening: (id) => chat.isOpening(id),
  })
  const continued: SessionId[][] = []
  const chat: ChatService = new ChatService({
    chats, pty, store, providers, conversations, terminals, launchPolicy, playbooks: { prepare },
    resolver: { requireSession: () => ({ cwd: dir }), requireFolder: (path: string) => path, isKnownWorktree: () => false },
    continues: (...pair: SessionId[]) => { continued.push(pair) },
    accounts: stubAccounts(), terminalsOn: () => [], running: { look: async () => runningNow(over.outside === true ? [runs(SID)] : []) }, configRoot: dir,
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
  return { providers, chat, chats, terminals, requests, engines, running, killed, spawned, prepare, imported, matchedTerminal, stopped, continued }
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
    ['a program Apiary did not start', { outside: true }, 'outside Apiary'],
  ])('a start refused for %s ends nothing', async (_name, over, message) => {
    const { chat, matchedTerminal, killed, requests, spawned } = world(over)
    await matchedTerminal()
    await expect(chat.start(SID, { takeOver: true })).rejects.toThrow(message)
    await expect(chat.resumeInTerminal(SID)).rejects.toThrow(message)
    expect([killed, requests, spawned]).toEqual([[], [], []])
  })

  it('a terminal that cannot start leaves the chat running', async () => {
    const over: World = {}
    const { chat, chats, stopped } = world(over)
    await chat.start(SID, { takeOver: false })
    over.policy = POLICY
    await expect(chat.resumeInTerminal(SID)).rejects.toThrow('cannot be held')
    expect(stopped).toEqual([])
    expect(chats.has(SID)).toBe(true)
  })
})

describe('a chat and a terminal asked for while the last chat ends', () => {
  /** A running chat whose program takes until `leave` to go once it is stopped. */
  async function ending() {
    let leave = (): void => {}
    const w = world({ gone: new Promise<void>((resolve) => { leave = resolve }) })
    await w.chat.start(SID, { takeOver: false })
    return { ...w, leave: () => { leave() } }
  }
  /** The second start is refused while the program is still there, not made to wait for it. */
  const refusedNow = async (asked: Promise<unknown>, words: string): Promise<void> => {
    let said = 'nothing yet'
    asked.then(() => { said = 'opened' }, (e: unknown) => { said = errorMessage(e) })
    await vi.waitFor(() => { expect(said).toContain(words) })
  }

  it('the terminal came first: the chat is refused, and the terminal opens once the program has gone', async () => {
    const { chat, leave, requests, spawned, stopped } = await ending()
    const terminal = chat.resumeInTerminal(SID)
    await vi.waitFor(() => { expect(stopped).toEqual([SID]) })
    await refusedNow(chat.start(SID, { takeOver: true, person: true }), 'terminal is being opened')
    expect(spawned).toEqual([])
    leave()
    await terminal
    expect([requests.length, spawned.length]).toEqual([1, 1])
  })

  it.each([
    ['the chat came first', (chat: ChatService) => { void chat.stop(SID); return chat.start(SID, { takeOver: false }) }],
    ['the chat is being started again', (chat: ChatService) => chat.reload(SID, null)],
  ])('%s: the terminal is refused, and the chat opens once the program has gone', async (_name, open) => {
    const { chat, chats, leave, requests, spawned } = await ending()
    const opened = open(chat)
    await refusedNow(chat.resumeInTerminal(SID), 'chat is being opened')
    leave()
    await opened
    expect([requests.length, spawned.length, chats.has(SID)]).toEqual([2, 0, true])
  })

  it('two windows that ask for the terminal get the one', async () => {
    const { chat, leave, spawned } = await ending()
    const both = [chat.resumeInTerminal(SID), chat.resumeInTerminal(SID)]
    leave()
    await Promise.all(both)
    expect(spawned).toHaveLength(1)
  })
})

describe('a program that said it cannot take a conversation to its other surface', () => {
  const { capabilities } = PROVIDERS.antigravity
  const stays = { capabilities: { ...capabilities, sessions: { ...capabilities.sessions, changeSurface: false } } }

  it('its running chat is not ended for a terminal', async () => {
    const { providers, chat, chats, stopped, spawned } = world()
    await chat.start(SID, { takeOver: false })
    providers.report('antigravity', stays)
    await expect(chat.resumeInTerminal(SID)).rejects.toThrow('Antigravity cannot take a conversation from a chat to its terminal')
    expect([stopped, spawned]).toEqual([[], []])
    expect(chats.has(SID)).toBe(true)
  })

  it('its running terminal is not ended for a chat', async () => {
    const { providers, chat, matchedTerminal, killed, requests } = world()
    await matchedTerminal()
    providers.report('antigravity', stays)
    await expect(chat.start(SID, { takeOver: true })).rejects.toThrow('Antigravity cannot take a conversation from its terminal to a chat')
    expect([killed, requests]).toEqual([[], []])
  })

  it('a conversation open nowhere still opens on either', async () => {
    const { providers, chat, spawned } = world()
    providers.report('antigravity', stays)
    await chat.resumeInTerminal(SID)
    expect(spawned).toHaveLength(1)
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

  it('makes a fork the same way, restricted as its parent is', async () => {
    const { capabilities } = PROVIDERS.antigravity
    if (capabilities.chat === null) throw new Error('no chat')
    const forks: ProviderCapabilities = { ...capabilities, policy: 'enforced', chat: { ...capabilities.chat, fork: true } }
    const { chat, chats, requests, continued, imported } = world({ rowFrom: 'scan', capabilities: forks, policy: POLICY })
    expect((await chat.startFork(SID)).sessionId).toBe(MADE)
    expect(requests).toMatchObject([{ cwd: dir, forkOf: SID, policy: POLICY }])
    expect(requests[0]).not.toHaveProperty('sessionId')
    expect(continued).toEqual([[SID, MADE]])
    expect([chats.has(MADE), imported]).toEqual([true, [MADE]])
  })

  it('leaves a running chat alone when its program answers with that chat\'s conversation', async () => {
    const { chat, chats, engines, stopped } = world({ rowFrom: 'scan' })
    await chat.startNew(dir, { provider: 'antigravity' })
    await expect(chat.startNew(dir, { provider: 'antigravity' })).rejects.toThrow('Antigravity gave the new chat the conversation of one that is running')
    expect(stopped).toEqual([MADE])
    expect([engines[0]?.running, chats.has(MADE)]).toEqual([true, true])
  })

  it('refuses another provider\'s model and effort before anything is made, and is sent any other', async () => {
    const { chat, requests, killed, running } = world()
    await expect(chat.startNew(dir, { provider: 'antigravity', model: CHAT_MODELS[1]?.value })).rejects.toThrow('Antigravity does not have the model “opus”.')
    await expect(chat.startNew(dir, { provider: 'antigravity', effort: 'max' })).rejects.toThrow('Antigravity does not have the effort “max”.')
    // A terminal it would take over keeps running.
    running.add(SID)
    await expect(chat.start(SID, { takeOver: true, model: 'haiku' })).rejects.toThrow('Antigravity does not have the model “haiku”.')
    expect([requests, killed]).toEqual([[], []])
    running.clear()
    await chat.startNew(dir, { provider: 'antigravity', model: 'some-model-of-its-own', effort: 'low' })
    expect(requests.map((r) => [r.options.model, r.options.effort])).toEqual([['some-model-of-its-own', 'low']])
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

describe('the permission mode of a chat', () => {
  const { capabilities } = PROVIDERS.antigravity
  const chatPart = capabilities.chat
  if (chatPart === null) throw new Error('no chat')
  const restricted: World = { capabilities: { ...capabilities, policy: 'enforced', chat: { ...chatPart, fork: true } }, policy: POLICY }
  const modes = (requests: ReturnType<typeof world>['requests']): unknown[] => requests.map((r) => r.options.permissionMode)

  it('is the one picked for it, else the one chosen for its agent, else the agent\'s own', async () => {
    const chosen = world({ defaultMode: 'plan' })
    await chosen.chat.startNew(dir, { provider: 'antigravity', permissionMode: 'acceptEdits' })
    expect(modes(chosen.requests)).toEqual(['acceptEdits'])
    for (const [over, mode] of [[{ defaultMode: 'plan' }, 'plan'], [{}, undefined]] as const) {
      const { chat, requests } = world(over)
      await chat.startNew(dir, { provider: 'antigravity' })
      await chat.start(SID, { takeOver: false })
      expect(modes(requests)).toEqual([mode, mode])
    }
  })

  it('is the chosen one for a fork too', async () => {
    const { chat, requests } = world({ defaultMode: 'plan', capabilities: { ...capabilities, chat: { ...chatPart, fork: true } } })
    await chat.startFork(SID)
    expect(modes(requests)).toEqual(['plan'])
  })

  it('is never one the agent no longer has', async () => {
    const { chat, requests } = world({ defaultMode: 'plan', capabilities: { ...capabilities, chat: { ...chatPart, permissionModes: ['manual', 'auto'] } } })
    await chat.startNew(dir, { provider: 'antigravity' })
    expect(modes(requests)).toEqual([undefined])
  })

  it('asks in a restricted session, whatever was chosen or picked', async () => {
    const { chat, requests } = world({ ...restricted, defaultMode: 'auto' })
    await chat.startFork(SID)
    await chat.start(SID, { takeOver: false, permissionMode: 'acceptEdits' })
    expect(modes(requests)).toEqual(['manual', 'manual'])
  })

  it('cannot be loosened while a restricted chat runs', async () => {
    const { chat, engines } = world(restricted)
    await chat.start(SID, { takeOver: false })
    expect(() => { chat.setPermissionMode(SID, 'auto') }).toThrow('must ask before it acts')
    expect(() => { chat.setPermissionMode(SID, 'acceptEdits') }).toThrow('must ask before it acts')
    chat.setPermissionMode(SID, 'plan')
    chat.setPermissionMode(SID, 'manual')
    expect(engines[0]?.modes).toEqual(['plan', 'manual'])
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
