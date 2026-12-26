/** Codex as a provider: its parts, and its sessions read from Apiary's journals of them. */
import { UUID_RE } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import type { AgentProvider } from '../agent'
import type { ProviderContext } from '../types'
import { createCodexChat } from './chat'
import { createCodexConversations } from './conversations'
import { createCodexLaunch } from './launch'
import { createCodexUsage } from './usage'
import { probeCodex } from './probe'
import { CODEX_ENV } from './process'
import { CodexRuns } from './server'

/** For each of the two short commands a look runs. */
const LOOK_LIMIT_MS = 8_000

export function createCodexAdapter(context: ProviderContext): AgentProvider {
  const { capabilities, screen } = PROVIDERS.codex
  const runs = new CodexRuns(context)
  const unsaid = new Set<string>()
  return {
    id: 'codex',
    capabilities,
    nativeId: UUID_RE,
    env: CODEX_ENV,
    source: context.source,
    journal: context.journal,
    screen,
    launch: createCodexLaunch({ ...context, isUnsaid: (nativeId) => unsaid.has(nativeId) }),
    chat: createCodexChat({ ...context, unsaid }),
    conversations: createCodexConversations({ runs, isOn: context.isOn }),
    accounts: null,
    // Every way Codex runs a prompt lets it use its tools.
    oneShot: null,
    handover: null,
    processes: null,
    usage: createCodexUsage(runs, context.now),
    probe: () => probeCodex((args) => runs.output(args, LOOK_LIMIT_MS)),
    close: () => runs.stop(),
  }
}
