import { join } from 'node:path'
import { IPC } from '@shared/api'
import { PROVIDER_IDS, asPtyId, type ProviderId, type SessionId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES, RELEASED_PROVIDERS, type ProvidersState } from '@shared/domain/provider'
import { createClaudeChat, type ClaudeChatDeps } from '../chat/claudeChat'
import { createClaudeHandover } from '../chat/claudeHandover'
import type { ChatService } from '../chat/chatService'
import type { ClaudeLaunchDeps } from '../providers/claude/claudeLaunch'
import { fireAndForget } from '../log/fireAndForget'
import type { TerminalService } from '../terminals/terminalService'
import { realPathOrSelf } from '../git/gitService'
import { ConversationSync, type ConversationSyncDeps } from '../providers/conversationSync'
import type { PtyManager } from '../pty/ptyManager'
import { ProviderSwitchService } from '../sessions/providerSwitch'
import { ActiveTabsService, type ActiveTabsDeps } from '../terminals/activeTabsService'
import { atKnownLimit } from './scheduleContainer'
import { DEFAULT_PROVIDER_PREFS, type ProviderSettings } from '@shared/settings/providers'
import type { LaunchAccounts } from '../accounts/accountService'
import { ClaudeOneShot } from '../claude/claudeOneShot'
import type { ProcessIsolation } from '../exec/processIsolation'
import { createExec } from '../exec/run'
import { createAntigravityAdapter } from '../providers/antigravity'
import { createClaudeAdapter } from '../providers/claude/claudeAdapter'
import { createCodexAdapter } from '../providers/codex'
import { createSessionJournal } from '../providers/journal/journal'
import { ProviderRegistry } from '../providers/registry'
import { ClaudeProjectsSource, projectsDir } from '../sources/claudeProjects'
import type { SessionSource } from '../sources/sessionSource'
import type { SessionStore } from '../store/sessionStore'
import type { SettingsService } from '../settings/settingsService'
import { broadcast } from '../windows/broadcast'
import type { ContainerPaths } from './containerPaths'
import type { RuntimeEnv } from './env'

/** What the person chose about providers, and whether unreleased ones may be switched on. */
export interface ProviderChoices {
  settings: () => ProviderSettings
  onSettingsChanged: (listener: () => void) => () => void
  /** `APIARY_PREVIEW_PROVIDERS`, never set when packaged. */
  preview: boolean
  /** False under `APIARY_NO_PATH_PROVIDERS`: a provider with no program path set is "not found". */
  searchPath: boolean
}

/** Claude only, as a test graph or a fresh install has it. */
export const CLAUDE_ONLY: ProviderChoices = {
  settings: () => ({ claudeBin: null, providers: DEFAULT_PROVIDER_PREFS, defaultProvider: 'claude' }),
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

/** The released providers; in a preview run, every one with a chat or a terminal. */
function selectableProviders(preview: boolean): ReadonlySet<ProviderId> {
  if (!preview) return new Set(RELEASED_PROVIDERS)
  return new Set(PROVIDER_IDS.filter((id) => PROVIDER_CAPABILITIES[id].chat !== null || PROVIDER_CAPABILITIES[id].terminal !== null))
}

export interface ProvidersInput {
  choices: ProviderChoices
  claudeSource: SessionSource
  accounts: LaunchAccounts
  claudeBin: () => string | null
  /** What only Claude's parts need: its chat's process seam and limits, its account folders and outside processes. */
  claude: Pick<ClaudeChatDeps, 'spawn' | 'onLimits'> & Pick<ClaudeLaunchDeps, 'configRootFor' | 'elsewhere'>
  store: SessionStore
  journalsDir: string
  /** A journal's text was rewritten or removed: drop what was derived from it and reload what shows it. */
  textReplaced: (sessionId: SessionId) => void | Promise<void>
  isolation: ProcessIsolation | null
  world: ConversationWorld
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
}

/** The three adapters, the registry that is the rest of main's way to them, and the conversation sync. Construction only. */
export function createProviders(input: ProvidersInput): Providers {
  const { choices, store, world } = input
  const now = (): number => Date.now()
  const root = join(input.journalsDir, 'antigravity')
  const binary = (): string | null => choices.settings().providers.antigravity.binary
  const journal = createSessionJournal({
    root, now, textReplaced: input.textReplaced,
    updateEngine: (id, patch) => { store.providers.updateEngine(id, patch) },
  })
  const oneShot = (): ClaudeOneShot => new ClaudeOneShot({ claudeBin: input.claudeBin })
  /** The state the windows last heard. */
  let announced = ''
  const announce = (state: ProvidersState): void => {
    announced = JSON.stringify(state)
    broadcast(IPC.providersChanged, state)
  }
  const claudeChat = createClaudeChat({
    claudeBin: () => input.claudeBin() ?? undefined, accounts: input.accounts, spawn: input.claude.spawn, onLimits: input.claude.onLimits,
    ...(input.isolation !== null ? { isolation: input.isolation } : {}),
  })
  const registry: ProviderRegistry = new ProviderRegistry({
    adapters: {
      claude: createClaudeAdapter({
        source: input.claudeSource, accounts: input.accounts, oneShot, chat: claudeChat,
        handover: createClaudeHandover({ accounts: input.accounts, oneShot }),
        launch: {
          claudeBin: () => input.claudeBin() ?? undefined, accounts: input.accounts,
          configRootFor: input.claude.configRootFor, elsewhere: input.claude.elsewhere,
        },
      }),
      antigravity: createAntigravityAdapter({
        binary, journal, now, isolation: input.isolation, searchPath: choices.searchPath,
        exec: createExec(),
        engine: { of: (id) => store.providers.engine(id), update: (id, patch) => { store.providers.updateEngine(id, patch) } },
        report: (seen) => { registry.report('antigravity', seen) },
        isOn: () => registry.isEnabled('antigravity'),
        journals: journalFiles(root),
      }),
      codex: createCodexAdapter(),
    },
    settings: choices.settings,
    selectable: selectableProviders(choices.preview),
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
    journalOf: (id) => (id === 'antigravity' ? journal : null),
    rows: {
      get: (id) => {
        const row = store.getSession(id)
        return row === null ? null : { cwd: row.cwd, lastActiveAtMs: row.lastActiveAtMs ?? 0 }
      },
      of: (provider) => store.allSessions().filter((s) => s.provider === provider),
    },
    engine: { of: (id) => store.providers.engine(id), update: (id, patch) => { store.providers.updateEngine(id, patch) } },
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
  world.pty.onExit((id) => { fireAndForget(conversations.settle(asPtyId(id)), 'auto-import') })
  return { registry, conversations }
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
    atLimit: (id) => atKnownLimit({ store, accounts, usage }, id),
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

export function providerMeters(registry: ProviderRegistry, choices: ProviderChoices) {
  return {
    providerSelectable: (id: ProviderId): boolean => selectableProviders(choices.preview).has(id),
    antigravityUsage: {
      isOn: (): boolean => registry.isEnabled('antigravity'),
      read: () => registry.get('antigravity').usage?.() ?? Promise.reject(new Error('Antigravity reports no usage')),
      onChanged: choices.onSettingsChanged,
    },
  }
}

/** `ClaudeProjectsSource` reads `<root>/projects`; a journal folder is that folder itself. */
function journalFiles(root: string): SessionSource {
  return new class extends ClaudeProjectsSource {
    override readonly watchDir = root
  }(root)
}

/** The folders whose session files are watched: Claude's first, then the journals. */
export function watchedDirs(registry: ProviderRegistry, configRoot: string): [string, ...string[]] {
  return [projectsDir(configRoot), ...registry.journalDirs()]
}
