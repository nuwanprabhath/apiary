import { homedir } from 'node:os'
import type { ChatService } from '../chat/chatService'
import { dirname, join } from 'node:path'
import type { ProcessIsolation } from '../exec/processIsolation'
import { BrowserWindow, webContents, type WebContents } from 'electron'
import { IPC } from '@shared/api'
import type { EscalationsParts } from './escalationsContainer'
import { asSessionId, PROVIDER_IDS, type SessionId } from '@shared/domain/ids'
import { sessionTitle } from '@shared/sessionTitle'
import { createReadAccess, type ReadAccess } from '../providers/helperAccess'
import type { ProviderRegistry } from '../providers/registry'
import type { PtyManager } from '../pty/ptyManager'
import type { SessionKnowledge } from '../knowledge/types'
import type { ToolDeps, ToolProviders } from '../residents/mcp/toolKit'
import type { AccountService } from '../accounts/accountService'
import { createExec } from '../exec/run'
import type { VirtualContentsRegistry } from '../remote/virtualContents'
import { log } from '../log/logger'
import { builtinKindIds, kindLookup, showDataKinds } from '../residents/kinds'
import { nodeKindFiles } from '../residents/kinds/kindHost'
import { NodeProbe } from '../residents/kinds/nodeProbe'
import { installedNode } from '../residents/kinds/installedNode'
import { loginShell } from '../exec/loginShell'

/** A login shell may load nvm or a slow profile before it answers. */
const NODE_PROBE_TIMEOUT_MS = 15_000

/** Where `node` is for the turn guard's hook, asked of the login shell Apiary starts claude through. */
export function createNodeProbe(): NodeProbe {
  return new NodeProbe(createExec({ scope: 'residents', timeoutMs: NODE_PROBE_TIMEOUT_MS }), loginShell(), () => installedNode(homedir(), process.env))
}
import { searchPathFrom } from '../exec/toolPath'
import { readManifestKinds } from '../residents/kinds/manifestKind'
import { ResidentService } from '../residents/residentService'
import type { SettingsService } from '../settings/settingsService'
import type { UsageFeed } from '../statusBar/claudeUsage/usageFeed'
import type { SessionStore } from '../store/sessionStore'
import { broadcast } from '../windows/broadcast'
import { sendEvent, type EventTarget } from '../windows/sendEvent'
import type { TabRegistry } from '../windows/tabRegistry'
import type { ContainerPaths } from './containerPaths'
import type { KnowledgeParts } from './knowledgeContainer'
import type { PrivacyGate } from '../privacy/privacyGate'
import { writeTurnOrigin } from '../proactive/turnGuard'

/** The window last in front (or the first, before any was focused): where "open this session" goes. */
export function frontWindow(tabMover: { recentFirst(): readonly number[] }): WebContents | null {
  const id = tabMover.recentFirst().find((n) => (webContents.fromId(n) ?? null) !== null)
  if (id !== undefined) return webContents.fromId(id) ?? null
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())?.webContents ?? null
}

/** A tool check (`python3 --version`, `glab auth status`) that takes longer than this counts as missing. */
const PROBE_TIMEOUT_MS = 15_000

/**
 * The resident agents over this machine's sessions, tabs and default account, built by
 * `createContainer` (and by the contract loopback, so both run the same wiring), over the knowledge
 * index and its digester (`createKnowledge`).
 */
export function createResidents(o: {
  /** Where `node` is for Regent's turn guard (`NodeProbe`); shared with the investigation guard. */
  node: NodeProbe
  settingsService: SettingsService
  paths: Pick<ContainerPaths, 'residentsDir'>
  store: SessionStore
  accounts: AccountService
  knowledge: Pick<KnowledgeParts, 'service' | 'digester'>
  tabRegistry: TabRegistry
  service: { claudeBin: string | null; plugins: { usage: UsageFeed }; chat: Pick<ChatService, 'state' | 'terminalsOf'>; pty?: Pick<PtyManager, 'providerOf'> }
  /** Whether a resident may read a session (`helpersMayRead`); a graph without one reads Claude's only. */
  access?: ReadAccess
  /** The person's providers; absent where only Claude is wired. */
  providers?: Pick<ProviderRegistry, 'isEnabled' | 'state'>
  ipcState: { tabMover: { recentFirst(): readonly number[] } }
  windowManager: { windowNumberFor(webContentsId: number): number | null }
  /** The remote windows showing this machine at a home machine: where a resident's "open this session" goes first. */
  virtualContents: Pick<VirtualContentsRegistry, 'list'>
  version: string
  /** Where the bundled programs are (`resolveResourcesDir`). */
  resourcesDir: string
  /** What a resident's digest and cycles ask before they send anything. */
  privacyGate?: PrivacyGate
  isolation?: ProcessIsolation
  /** Proactive mode's gate and offers for the tools; null while the mode is off. */
  proactive?: ToolDeps['proactive']
  /** The person's own CI job ops for `ci_job`, set once the proactive runtime is built. */
  ciJobs?: ToolDeps['ciJobs']
  /** Regent's escalation tools, and the notice that Regent started (`escalationsContainer.ts`). */
  escalations?: Pick<EscalationsParts, 'control' | 'statuses'>
  /** The read-only GitLab token as `GITLAB_TOKEN` (`AgentToken.env`), for Regent's shells; empty when none is set. */
  agentEnv?: () => Promise<Record<string, string>>
}): ResidentService {
  const searchPath = (): string => searchPathFrom(process.env.PATH)
  // Kinds the user dropped in as folders: read once at start, never watched (ADR-0022).
  const dataKinds = readManifestKinds(join(dirname(o.paths.residentsDir), 'resident-kinds'), builtinKindIds(), (folder, reason) => {
    log.warn('residents', 'resident kind folder refused', { folder, reason })
  })
  showDataKinds(dataKinds)
  const kinds = kindLookup({
    resourceDir: (kindId) => join(o.resourcesDir, 'residents', kindId),
    exec: createExec({ scope: 'residents', timeoutMs: PROBE_TIMEOUT_MS, env: { PATH: searchPath() } }),
    searchPath,
    files: nodeKindFiles,
    node: o.node,
    ...(o.agentEnv !== undefined ? { agentEnv: o.agentEnv } : {}),
    warn: (message, fields) => { log.warn('residents', message, fields) },
  }, dataKinds)
  // The window last in front (or the first, before any was focused): where a resident's "open this session" goes.
  const front = (): WebContents | null => frontWindow(o.ipcState.tabMover)
  const access = o.access ?? claudeOnlyAccess(o.store, o.service.chat)
  // Residents run under the default account, so they see only its sessions; and only those of an agent they may read.
  const scoped = scopeToAccount({
    session: (id) => {
      const found = o.store.getSession(id)
      return found === null || found.archived ? null : { title: sessionTitle(found), provider: found.provider }
    },
    sessionsStarting: (start) => o.store.sessionIdsStarting(start, SHORT_ID_MATCHES),
    knowledge: o.knowledge.service,
  }, residentSees({
    mayRead: access.may,
    readOtherAccounts: () => o.settingsService.get().readOtherAccounts,
    accountOf: (id) => o.accounts.accountOf(id),
    defaultId: () => o.accounts.defaultId(),
  }))
  return new ResidentService({
    settings: {
      get: () => o.settingsService.get().residents,
      set: (list) => { o.settingsService.applyPayload({ residents: list }, new Set()) },
      onChange: (fn) => o.settingsService.onChange((next, prev) => { if (next.residents !== prev.residents) fn() }),
    },
    awayRange: () => o.settingsService.get().proactive.away,
    root: o.paths.residentsDir,
    writeTurnOrigin,
    knowledge: scoped.knowledge,
    digest: o.knowledge.digester,
    usagePercent: () => o.service.plugins.usage.fiveHourPercent(o.accounts.defaultId()),
    weeklyUsagePercent: () => o.service.plugins.usage.sevenDayPercent(o.accounts.defaultId()),
    claudeBin: () => o.service.claudeBin ?? undefined,
    launchEnv: () => o.accounts.launchEnv(o.accounts.defaultId()),
    reportLimits: (limits) => { o.service.plugins.usage.reported(o.accounts.defaultId(), limits) },
    tools: {
      ...(o.proactive !== undefined ? { proactive: o.proactive } : {}),
      ...(o.ciJobs !== undefined ? { ciJobs: o.ciJobs } : {}),
      ...(o.escalations !== undefined ? { escalations: () => o.escalations?.control ?? null } : {}),
      session: scoped.session,
      sessionsStarting: scoped.sessionsStarting,
      isRunning: (id) => {
        const state = o.service.chat.state(id)
        return (state !== null && state.status !== 'exited') || o.service.chat.terminalsOf(id).length > 0
      },
      openSession: (id) => { sendOpenSession(o.virtualContents.list(), front(), id) },
      openTabs: () => o.tabRegistry.list().map((tab) => {
        const running = tab.ptyId === null ? null : o.service.pty?.providerOf(tab.ptyId) ?? null
        // A tab of a provider this build does not know goes with the one no consent ever opens.
        return { ...tab, provider: running ?? access.providerOf(tab.key) ?? 'codex' }
      }),
      providers: toolProviders(access, o.providers, o.store),
      focusedWindow: () => {
        const target = front()
        return target === null ? null : o.windowManager.windowNumberFor(target.id)
      },
    },
    kindOf: kinds,
    onChanged: (statuses) => {
      broadcast(IPC.residentsChanged, statuses)
      o.escalations?.statuses(statuses)
    },
    onMessage: (push) => { broadcast(IPC.residentMessage, push) },
    version: o.version,
    ...(o.privacyGate !== undefined ? { privacyGate: o.privacyGate } : {}),
    ...(o.isolation !== undefined ? { isolation: o.isolation } : {}),
  })
}

/** What a graph built without the providers allows: Claude's sessions only. */
function claudeOnlyAccess(store: SessionStore, chat: Pick<ChatService, 'state'>): ReadAccess {
  return createReadAccess({
    helpersMayRead: (provider) => provider === 'claude',
    live: (id) => chat.state(id)?.provider ?? null,
    stored: { providerOf: (id) => store.providers.providerOf(id), isUnknownProvider: (id) => store.providers.isUnknownProvider(id) },
  })
}

function toolProviders(access: ReadAccess, registry: Pick<ProviderRegistry, 'isEnabled' | 'state'> | undefined, store: SessionStore): ToolProviders {
  const others = PROVIDER_IDS.filter((id) => id !== 'claude')
  return {
    several: () => others.some((id) => registry?.isEnabled(id) === true),
    defaultProvider: () => registry?.state().defaultProvider ?? 'claude',
    mayRead: access.mayReadProvider,
    withheld: () => {
      const hidden = others.filter((id) => !access.mayReadProvider(id))
      if (hidden.length === 0) return []
      const rows = store.visibleSessions()
      return hidden.map((provider) => ({ provider, count: rows.filter((s) => s.provider === provider).length })).filter((w) => w.count > 0)
    },
  }
}

/** Whether a resident (always run under the default account) may see a session: any, when the person allowed it, else the default account's. Read on every call. */
export function residentSees(o: {
  /** Asked first, on every call: a session of an agent without its consent is nobody's to see. */
  mayRead: (id: SessionId) => boolean
  readOtherAccounts: () => boolean
  accountOf: (id: SessionId) => unknown
  defaultId: () => unknown
}): (id: SessionId) => boolean {
  return (id) => o.mayRead(id) && (o.readOtherAccounts() || o.accountOf(id) === o.defaultId())
}

/** Asked for this many sessions with one short id: enough to say it fits several. */
const SHORT_ID_MATCHES = 20

type ScopedLookups = Required<Pick<ToolDeps, 'session' | 'sessionsStarting'>> & { knowledge: SessionKnowledge }

/**
 * The session lookups a resident's tools reach, narrowed to the sessions `sees` lets through: one
 * it may not see is an unknown id to `session`, has no topics, cannot be read and is never found.
 */
export function scopeToAccount(
  o: ScopedLookups,
  sees: (id: SessionId) => boolean,
): ScopedLookups {
  const { knowledge } = o
  return {
    session: (id) => (sees(asSessionId(id)) ? o.session(id) : null),
    sessionsStarting: (start) => o.sessionsStarting(start).filter((id) => sees(asSessionId(id))),
    knowledge: {
      find: async (query, limit) => (await knowledge.find(query, limit)).filter((hit) => sees(hit.sessionId)),
      topics: async (id) => (sees(id) ? knowledge.topics(id) : []),
      read: async (id, options) => (sees(id) ? knowledge.read(id, options) : null),
      jobs: async (id) => (sees(id) ? (await knowledge.jobs?.(id)) ?? null : null),
      resumeFacts: async (id) => (sees(id) ? (await knowledge.resumeFacts?.(id)) ?? null : null),
    },
  }
}

/**
 * A session a resident opens goes to the remote windows showing this machine, when any is open: the
 * person is looking at this machine from home, not at its own screen. Otherwise to `front`.
 */
export function sendOpenSession(remoteWindows: readonly (EventTarget & { isDestroyed(): boolean })[], front: EventTarget | null, id: SessionId): void {
  const open = remoteWindows.filter((w) => !w.isDestroyed())
  if (open.length === 0) { sendEvent(front, IPC.openSessionRequested, id); return }
  for (const target of open) sendEvent(target, IPC.openSessionRequested, id)
}
