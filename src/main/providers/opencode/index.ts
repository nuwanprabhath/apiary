/** OpenCode as a provider: its parts, and its sessions read from Apiary's journals of them. */
import { PROVIDERS } from '@shared/providers'
import { createAcpChat } from '../acp/acpChat'
import { createAcpConversations } from '../acp/acpConversations'
import { ProgramRuns } from '../program/programRuns'
import type { AgentProvider } from '../agent'
import type { ProviderContext } from '../types'
import { OPENCODE_ENV } from './command'
import { openCodeDialect } from './dialect'
import { createOpenCodeLaunch, createOpenCodeProcesses } from './launch'
import { OPENCODE_ID } from './nativeId'
import { openCodeProbe } from './probe'
import { openCodeStarts, type OpenCodeProgram } from './start'
import { createOpenCodeUsage } from './usage'

export function createOpenCodeAdapter(context: ProviderContext): AgentProvider {
  const { binary, searchPath, now } = context
  const runs = new ProgramRuns('opencode', OPENCODE_ENV)
  const program: OpenCodeProgram = { binary, searchPath, runs }
  const starts = openCodeStarts({ runs })
  const dialect = openCodeDialect(starts)
  return {
    id: 'opencode',
    capabilities: PROVIDERS.opencode.capabilities,
    nativeId: OPENCODE_ID,
    env: OPENCODE_ENV,
    source: context.source,
    journal: context.journal,
    screen: PROVIDERS.opencode.screen,
    launch: createOpenCodeLaunch(program, starts, now),
    chat: createAcpChat(dialect, context),
    conversations: createAcpConversations(dialect, { ...context, shortLived: runs }),
    accounts: null,
    oneShot: null,
    handover: null,
    processes: createOpenCodeProcesses({ binary }),
    usage: createOpenCodeUsage(program, now),
    probe: openCodeProbe(program),
    close: () => runs.stop(),
  }
}
