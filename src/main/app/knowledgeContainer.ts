import { join } from 'node:path'
import type { AccountService } from '../accounts/accountService'
import { ClaudeOneShot } from '../claude/claudeOneShot'
import { Digester } from '../knowledge/digester'
import { KnowledgeService } from '../knowledge/knowledgeService'
import { KnowledgeStore } from '../knowledge/knowledgeStore'
import type { ProjectLookup } from '../knowledge/resumeFacts'
import { ScheduledJobReader } from '../knowledge/scheduledJobs'
import { scanHistory, withoutResidentSessions } from '../proactive/historyScan'
import type { SearchService } from '../search/searchService'
import type { SessionStore } from '../store/sessionStore'
import type { PrivacyGate } from '../privacy/privacyGate'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { UNRECORDED_PROVIDER, UTILITY_PROVIDER } from '@shared/domain/provider'
import { helpersReadFreely } from '@shared/providers'
import type { ProviderRegistry } from '../providers/registry'
import type { OneShot } from '../providers/types'
import type { BackgroundTask } from '@shared/backgroundTasks'

/**
 * One caller's runner for a one-off question, from the utility provider's adapter, made at the first
 * question (the registry is built after some callers). A request without an environment runs under `env`.
 */
export function utilityRunner(providers: Pick<ProviderRegistry, 'get'>, env: () => Record<string, string>): OneShot {
  let made: OneShot | null = null
  const runner = (): OneShot => {
    if (made !== null) return made
    const { oneShot } = providers.get(UTILITY_PROVIDER)
    if (oneShot === null) throw new Error('This agent cannot answer a one-off question.')
    made = oneShot()
    return made
  }
  return {
    get busy() { return made?.busy ?? false },
    cancel: () => { made?.cancel() },
    run: async (req) => runner().run({ ...req, env: req.env ?? env() }),
  }
}

type HistoryDeps = Parameters<typeof scanHistory>[0]

/** The "Learn from my history" scan's wiring, over the digests: one runner, so Cancel stops the call in flight. */
export function proactiveHistory(o: {
  runner: HistoryDeps['runner'] & { cancel(): void }
  allows: () => boolean
  store: Pick<SessionStore, 'visibleSessions'>
  residentsDir: string
  knowledge: HistoryDeps['knowledge']
  mayRead: (sessionId: string) => boolean
  env: () => HistoryDeps['env']
}): { history: (cancelled: () => boolean) => ReturnType<typeof scanHistory>; cancelHistory: () => void } {
  return {
    history: (cancelled) => scanHistory({
      cancelled,
      allows: o.allows,
      mayRead: o.mayRead,
      sessions: async () => (await withoutResidentSessions(o.store.visibleSessions(), o.residentsDir))
        .map((s) => ({ sessionId: s.sessionId, lastActive: s.lastActiveAtMs ?? s.fileMtimeMs })),
      knowledge: o.knowledge, runner: o.runner, env: o.env(), model: 'haiku',
    }),
    cancelHistory: () => { o.runner.cancel() },
  }
}

export interface KnowledgeParts {
  store: KnowledgeStore
  service: KnowledgeService
  digester: Digester
}

/** Where the digests and the residents' folders are; each defaults beside the session database. */
export interface KnowledgePaths {
  knowledgeDbPath?: string
  residentsDir?: string
  /** Whether the digester may read a session. Without it, Claude's sessions only. */
  mayRead?: (sessionId: string) => boolean
  /** The digester's runner. Without it, a `claude` of the configured program. */
  digestRunner?: OneShot
}

export interface KnowledgeInputs extends KnowledgePaths {
  dataDir: string
  store: SessionStore
  search: SearchService
  accounts: AccountService
  claudeBin: () => string | null
  /** What the digester asks before it sends a transcript. Omitted in a test without settings. */
  privacyGate?: PrivacyGate
  /** The session's running background tasks, for `read`'s neighbour `jobs`. */
  backgroundTasks?: (sessionId: SessionId) => Promise<BackgroundTask[]>
  project?: ProjectLookup
}

/** A session of Claude's, as far as its row says; a provider this version does not know is not. */
const claudeOwn = (store: SessionStore, id: SessionId): boolean => helpersReadFreely(store.providers.providerOf(id) ?? UNRECORDED_PROVIDER)

/**
 * The knowledge index's part of the composition root (`createServices` calls it). Nothing here
 * starts: the digester runs only when a resident resumes it.
 */
export function createKnowledge(inputs: KnowledgeInputs): KnowledgeParts {
  const store = new KnowledgeStore(inputs.knowledgeDbPath ?? join(inputs.dataDir, 'knowledge.db'))
  return {
    store,
    service: new KnowledgeService({ store: inputs.store, search: inputs.search, knowledge: store, scheduled: new ScheduledJobReader(), residentsDir: inputs.residentsDir ?? join(inputs.dataDir, 'residents'), ...(inputs.backgroundTasks !== undefined ? { backgroundTasks: inputs.backgroundTasks } : {}), ...(inputs.project !== undefined ? { project: inputs.project } : {}) }),
    digester: new Digester({
      store,
      sessions: () => inputs.store.visibleSessions().map((s) => ({
        sessionId: s.sessionId, file: s.filePath, cwd: s.cwd, lastActive: s.lastActiveAtMs ?? s.fileMtimeMs,
        accountId: inputs.accounts.accountOf(s.sessionId),
      })),
      runner: inputs.digestRunner ?? new ClaudeOneShot({ claudeBin: inputs.claudeBin }),
      mayRead: inputs.mayRead ?? ((id) => claudeOwn(inputs.store, asSessionId(id))),
      accounts: inputs.accounts,
      gateAllows: () => inputs.privacyGate?.allows('backgroundDigest') ?? true,
      residentsDir: inputs.residentsDir ?? join(inputs.dataDir, 'residents'),
    }),
  }
}
