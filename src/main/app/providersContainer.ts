import { join } from 'node:path'
import { IPC } from '@shared/api'
import { PROVIDER_IDS, asPtyId, type ProviderId, type SessionId } from '@shared/domain/ids'
import { canStart, type ProvidersState } from '@shared/domain/provider'
import type { ChatService } from '../chat/chatService'
import { fireAndForget } from '../log/fireAndForget'
import type { TerminalService } from '../terminals/terminalService'
import { realPathOrSelf } from '../git/gitService'
import { ConversationSync, type ConversationSyncDeps } from '../providers/conversationSync'
import type { PtyManager } from '../pty/ptyManager'
import { ProviderSwitchService } from '../sessions/providerSwitch'
import { ActiveTabsService, type ActiveTabsDeps } from '../terminals/activeTabsService'
import { atKnownLimit } from './scheduleContainer'
import { byProvider } from '@shared/providers'
import { DEFAULT_SETTINGS_PAYLOAD } from '@shared/settingsDefaults'
import type { AgentSettings, SharedChoices } from '@shared/settings/providerOptions'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import type { LaunchAccounts } from '../accounts/accountService'
import type { ProcessIsolation } from '../exec/processIsolation'
import { isNoSuchProgram } from '../exec/shellExit'
import { watchingStarts } from '../providers/startChecks'
import { createSessionJournal } from '../providers/journal/journal'
import { journalSource } from '../providers/journal/journalSource'
import type { EngineStates } from '../providers/journal/types'
import { ProviderRegistry } from '../providers/registry'
import type { AgentProvider } from '../providers/agent'
import { agentAdapter } from '../providers/agentAdapter'
import type { ProviderAdapter, ProviderContext } from '../providers/types'
import type { SessionStore } from '../store/sessionStore'
import type { SettingsService } from '../settings/settingsService'
import { broadcast } from '../windows/broadcast'
import type { ContainerPaths } from './containerPaths'
import type { RuntimeEnv } from './env'

/** What the person chose about providers, and whether a test may add its own. */
export interface ProviderChoices {
  settings: () => AgentSettings & SharedChoices
  onSettingsChanged: (listener: () => void) => () => void
  /** `APIARY_PREVIEW_PROVIDERS`, never set when packaged. */
  preview: boolean
  /** False under `APIARY_NO_PATH_PROVIDERS`: a provider with no program path set is "not found". */
  searchPath: boolean
}

/** Only the agent that is always on, as a test graph or a fresh install has it. */
export const FRESH_CHOICES: ProviderChoices = {
  settings: () => ({ ...DEFAULT_SETTINGS_PAYLOAD, providers: DEFAULT_PROVIDER_PREFS, providerOptions: {} }),
  onSettingsChanged: () => () => {},
  preview: false,
  searchPath: false,
}

export function providerOptions(
  paths: Pick<ContainerPaths, 'journalsDir'>, settings: Pick<SettingsService, 'get' | 'onChange'>, env: Pick<RuntimeEnv, 'previewProviders' | 'noPathProviders'>,
): { journalsDir: string; providers: ProviderChoices; onTextReplaced: (sessionId: SessionId) => void } {
  return {
    journalsDir: paths.journalsDir,
    providers: { settings: () => settings.get(), onSettingsChanged: (listener) => settings.onChange(() => { listener() }), preview: env.previewProviders, searchPath: !env.noPathProviders },
    onTextReplaced: (id) => { broadcast(IPC.treeChanged, { sessions: [id], rewritten: true }) },
  }
}

/** Those with a chat or a terminal: a provider whose code is not written has no part, so nobody can switch it on. */
const selectableProviders = (adapters: Record<ProviderId, ProviderAdapter>): ReadonlySet<ProviderId> =>
  new Set(PROVIDER_IDS.filter((id) => adapters[id].chat !== null || adapters[id].launch !== null))

export type MakeAgent = (context: ProviderContext) => AgentProvider

declare const testOnly: unique symbol
/**
 * Test-only: adapters used in place of the built-in ones, so a provider with no code in `src/` runs in the real graph.
 * Only `tests/fixtures/testAdapters.ts` makes one, and `createProviders` refuses it without the preview flag, which is never set when packaged.
 */
export interface TestAdapters {
  readonly [testOnly]: true
  readonly make: Partial<Record<ProviderId, MakeAgent>>
}

export interface ProvidersInput {
  choices: ProviderChoices
  /** How each is made (`app/agents.ts`). */
  agents: Record<ProviderId, MakeAgent>
  store: SessionStore
  journalsDir: string
  /** A journal's text was rewritten or removed: drop what was derived from it and reload what shows it. */
  textReplaced: (sessionId: SessionId) => void | Promise<void>
  isolation: ProcessIsolation | null
  world: ConversationWorld
  testAdapters?: TestAdapters
}

/** What `ConversationSync` asks of the rest of main; read only when it runs, after everything is built. */
export interface ConversationWorld {
  pty: Pick<PtyManager, 'has' | 'onExit'>
  chat: () => Pick<ChatService, 'holds' | 'isOpening' | 'madeByChat'>
  terminals: () => Pick<TerminalService, 'holds' | 'isOpening'>
  added: ConversationSyncDeps['added']
}

export interface Providers {
  registry: ProviderRegistry
  conversations: ConversationSync
  /** What is known about an agent, or a choice about one, changed. */
  onStateChanged: (listener: () => void) => () => void
}

/** The adapters, the registry that is the rest of main's way to them, and the conversation sync. Construction only. */
export function createProviders(input: ProvidersInput): Providers {
  const { choices, store, world } = input
  const now = (): number => Date.now()
  if (input.testAdapters !== undefined && !choices.preview) throw new Error('Test adapters need the preview flag')
  const engine: EngineStates = {
    of: (id) => store.providers.engine(id),
    update: (id, patch) => { store.providers.updateEngine(id, patch) },
    ranInTerminal: (id) => conversations.ranInTerminal(id),
  }
  const startFailed = (id: ProviderId): void => { fireAndForget(registry.probe(id, true), 'app') }
  const build = (id: ProviderId, builtIn: MakeAgent): ProviderAdapter => {
    const root = join(input.journalsDir, id)
    const agent = (input.testAdapters?.make[id] ?? builtIn)({
      binary: () => choices.settings().providers[id].binary, searchPath: choices.searchPath,
      journal: createSessionJournal({ root, now, textReplaced: input.textReplaced, updateEngine: engine.update }),
      source: journalSource(id, root),
      engine, isolation: input.isolation, now,
      isOn: () => registry.isEnabled(id),
      report: (seen) => { registry.report(id, seen) },
    })
    return watchingStarts(agentAdapter(agent, { ids: store.nativeIds, capabilities: () => registry.capabilities(id) }), () => { startFailed(id) })
  }
  const listeners = new Set<() => void>()
  /** The state the windows last heard. */
  let announced = ''
  const announce = (state: ProvidersState): void => {
    announced = JSON.stringify(state)
    broadcast(IPC.providersChanged, state)
    for (const listener of [...listeners]) listener()
  }
  const adapters = byProvider(({ id }) => build(id, input.agents[id]))
  const registry: ProviderRegistry = new ProviderRegistry({
    adapters,
    settings: choices.settings,
    selectable: selectableProviders(adapters),
    providerOf: (id) => store.providers.providerOf(id),
    changed: announce,
  })
  // Switching a provider on or changing the default is a change to what the windows show; any other setting is not.
  choices.onSettingsChanged(() => {
    if (JSON.stringify(registry.state()) !== announced) announce(registry.state())
  })
  announced = JSON.stringify(registry.state())
  const conversations = new ConversationSync({
    registry,
    journalOf: (id) => registry.get(id).journal,
    rows: {
      get: (id) => {
        const row = store.getSession(id)
        return row === null ? null : { cwd: row.cwd, lastActiveAtMs: row.lastActiveAtMs ?? 0 }
      },
      of: (provider) => store.allSessions().filter((s) => s.provider === provider),
    },
    engine,
    now,
    realFolder: realPathOrSelf,
    surfaces: {
      chat: (id) => world.chat().holds(id),
      madeByChat: (id) => world.chat().madeByChat(id),
      terminal: (id) => world.terminals().holds(id),
      opening: (id) => world.chat().isOpening(id) || world.terminals().isOpening(id),
      alive: (ptyId) => world.pty.has(ptyId),
    },
    added: world.added,
  })
  // A new terminal's conversation is looked for once more when it ends.
  world.pty.onExit((id, code) => {
    fireAndForget(conversations.settle(asPtyId(id)), 'auto-import')
    // Which agent's it was is gone with the process, so each one that is on is looked for.
    if (isNoSuchProgram(code)) for (const each of PROVIDER_IDS) { if (registry.isEnabled(each)) startFailed(each) }
  })
  return { registry, conversations, onStateChanged: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } }
}

export interface ProviderSwitchInput {
  registry: ProviderRegistry
  store: SessionStore
  terminals: Pick<TerminalService, 'newSessionInFolder'>
  chat: Pick<ChatService, 'send' | 'stop' | 'onState' | 'state' | 'terminalBusy' | 'terminalsOf'>
  pty: Pick<PtyManager, 'killAndWait'>
  accounts: Pick<LaunchAccounts, 'accountOf'>
  usage: Parameters<typeof atKnownLimit>[0]['usage']
  linked: ((sessionIds: string[]) => void) | undefined
  conversations: Pick<ConversationSync, 'loadWithin'>
}

export function createProviderSwitch({ registry, store, terminals, chat, pty, accounts, usage, linked, conversations }: ProviderSwitchInput): ProviderSwitchService {
  return new ProviderSwitchService({
    registry, store,
    loadText: (id, ms) => conversations.loadWithin(id, ms),
    start: (cwd, start) => terminals.newSessionInFolder(cwd, start),
    stop: async (id) => {
      await chat.stop(id)
      await Promise.all(chat.terminalsOf(id).map((terminal) => pty.killAndWait(terminal)))
    },
    busy: async (id) => {
      const live = chat.state(id)
      if (live !== null && live.status !== 'exited') return live.status === 'busy' || live.permissions.length > 0 || live.elicitations.length > 0
      return (await chat.terminalBusy(id)).busy
    },
    atLimit: (id) => atKnownLimit({ store, providers: registry, accounts, usage, chat }, id),
    send: (id, text) => { chat.send(id, text) },
    onState: (listener) => chat.onState(listener),
    linked: () => { linked?.([]) },
  })
}

/** The Active section's statuses, each tab read as its session's provider. */
export function createActiveTabs(o: Pick<ActiveTabsDeps, 'pty' | 'chats' | 'transcripts' | 'conversations'> & {
  tabs: ActiveTabsDeps['tabs'] | undefined
  store: SessionStore
}): ActiveTabsService {
  return new ActiveTabsService({
    tabs: o.tabs ?? { list: () => [] },
    pty: o.pty,
    chats: o.chats,
    transcripts: o.transcripts,
    providerOfSession: (id) => o.store.providers.providerOf(id),
    conversations: o.conversations,
    now: () => Date.now(),
  })
}

/** What the last look found of an agent's program, for what asks nothing until it was found. `onFoundChanged` speaks only when that changes. */
export function foundProgram(id: ProviderId, { registry, onStateChanged }: Pick<Providers, 'registry' | 'onStateChanged'>) {
  const seen = (): { looked: boolean; found: boolean; version: string | null } => {
    const { readiness, version } = registry.state().providers.find((p) => p.id === id) ?? { readiness: 'checking', version: null }
    const looked = readiness !== 'checking'
    return { looked, found: looked && canStart(readiness), version }
  }
  return {
    looked: () => seen().looked, found: () => seen().found, version: () => seen().version,
    onFoundChanged: (listener: () => void): (() => void) => {
      let last = JSON.stringify(seen())
      return onStateChanged(() => {
        const now = JSON.stringify(seen())
        if (now === last) return
        last = now
        listener()
      })
    },
  }
}
