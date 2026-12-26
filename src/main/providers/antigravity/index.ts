/** Antigravity as a provider: its parts, and its sessions read from Apiary's journals of them. */
import { UUID_RE } from '@shared/domain/ids'
import type { SessionSource } from '../../sources/sessionSource'
import type { AcpChatDeps, AcpConversationsDeps } from '../acp/acpConversations'
import { VERSION_TIMEOUT_MS } from '../program/programRuns'
import type { AgentProvider } from '../agent'
import { createAntigravityChat, createAntigravityConversations } from './chat'
import { antigravityDialect } from './dialect'
import { createAntigravityLaunch, createAntigravityProcesses } from './launch'
import { createAntigravityProbe } from './probe'
import { ShortLivedAgy } from './shortLived'
import { createAntigravityUsage, USAGE_TIMEOUT_MS } from './usage'
import { PROVIDERS } from '@shared/providers'

export interface AntigravityAdapterDeps extends AcpChatDeps, Omit<AcpConversationsDeps, 'shortLived'> {
  /** Whether `agy` may be looked for on `PATH` when no path is set; no test may reach the real one. */
  searchPath: boolean
  source: SessionSource
}

export function createAntigravityAdapter(deps: AntigravityAdapterDeps): AgentProvider {
  const { binary, now, searchPath } = deps
  const shortLived = new ShortLivedAgy()
  return {
    id: 'antigravity',
    capabilities: PROVIDERS.antigravity.capabilities,
    nativeId: UUID_RE,
    env: antigravityDialect.env,
    source: deps.source,
    journal: deps.journal,
    screen: PROVIDERS.antigravity.screen,
    launch: createAntigravityLaunch({ binary, searchPath }),
    chat: createAntigravityChat(deps),
    conversations: createAntigravityConversations({ ...deps, shortLived }),
    accounts: null,
    oneShot: null,
    handover: null,
    processes: createAntigravityProcesses({ binary }),
    usage: createAntigravityUsage({ binary, now, searchPath, run: shortLived.run(USAGE_TIMEOUT_MS) }),
    probe: createAntigravityProbe({ binary, searchPath, run: shortLived.run(VERSION_TIMEOUT_MS) }),
    close: () => shortLived.stop(),
  }
}
