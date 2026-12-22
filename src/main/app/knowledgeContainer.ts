import { join } from 'node:path'
import type { AccountService } from '../accounts/accountService'
import { ClaudeOneShot } from '../claude/claudeOneShot'
import { Digester } from '../knowledge/digester'
import { KnowledgeService } from '../knowledge/knowledgeService'
import { KnowledgeStore } from '../knowledge/knowledgeStore'
import type { ProjectLookup } from '../knowledge/resumeFacts'
import { ScheduledJobReader } from '../knowledge/scheduledJobs'
import type { SearchService } from '../search/searchService'
import type { SessionStore } from '../store/sessionStore'
import type { PrivacyGate } from '../privacy/privacyGate'
import type { SessionId } from '@shared/domain/ids'
import type { BackgroundTask } from '@shared/backgroundTasks'

export interface KnowledgeParts {
  store: KnowledgeStore
  service: KnowledgeService
  digester: Digester
}

/** Where the digests and the residents' folders are; each defaults beside the session database. */
export interface KnowledgePaths {
  knowledgeDbPath?: string
  residentsDir?: string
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
  /** `WorktreeResolver.resolveProject`, for how a session's folder is now. */
  project?: ProjectLookup
}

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
      runner: new ClaudeOneShot({ claudeBin: inputs.claudeBin }),
      accounts: inputs.accounts,
      gateAllows: () => inputs.privacyGate?.allows('backgroundDigest') ?? true,
      residentsDir: inputs.residentsDir ?? join(inputs.dataDir, 'residents'),
    }),
  }
}
