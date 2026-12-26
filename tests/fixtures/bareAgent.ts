import { UUID_RE } from '@shared/domain/ids'
import { CAN_NOTHING } from '@shared/domain/provider'
import { OUTPUT_ONLY } from '@shared/screenProfiles'
import type { AgentProvider } from '../../src/main/providers/agent'

/** An agent with no part at all, under an id the registry knows: a test adds the one it is about. */
export const bareAgent = (): AgentProvider => ({
  id: 'codex', capabilities: CAN_NOTHING, nativeId: UUID_RE, env: { strip: [], keep: [] }, screen: OUTPUT_ONLY,
  source: null, journal: null, launch: null, chat: null, conversations: null, accounts: null, oneShot: null,
  handover: null, processes: null, usage: null, close: null,
  probe: () => Promise.resolve({ readiness: 'not-available', version: null }),
})
