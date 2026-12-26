/** Antigravity as a provider: its parts, and its sessions read from Apiary's journals of them. */
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { SCREEN_PROFILES } from '@shared/screenProfiles'
import type { ExecFn } from '../../exec/run'
import type { SessionSource } from '../../sources/sessionSource'
import type { ProviderAdapter } from '../types'
import { createAntigravityChat, type AntigravityChatDeps } from './chat'
import { createAntigravityConversations, type AntigravityConversationsDeps } from './conversations'
import { createAntigravityLaunch } from './launch'
import { createAntigravityProbe, VERSION_TIMEOUT_MS } from './probe'
import { ShortLivedAgy } from './shortLived'
import { createAntigravityUsage, USAGE_TIMEOUT_MS } from './usage'

export interface AntigravityAdapterDeps extends AntigravityChatDeps, Omit<AntigravityConversationsDeps, 'shortLived'> {
  /** Runs `ps`. */
  exec: ExecFn
  /** Whether `agy` may be looked for on `PATH` when no path is set; no test may reach the real one. */
  searchPath: boolean
  /** A source over `<journals>/antigravity`, which keeps Claude's layout. */
  journals: SessionSource
}

/** A journal has Claude's layout, so Claude's reader reads it; the provider stamp is what differs. */
function journalSource(journals: SessionSource): SessionSource {
  return {
    id: 'antigravity',
    watchDir: journals.watchDir,
    scan: async (opts) => (await journals.scan(opts)).map((m) => ({ ...m, provider: 'antigravity' })),
    readMeta: async (path) => {
      const meta = await journals.readMeta(path)
      return meta === null ? null : { ...meta, provider: 'antigravity' }
    },
    owns: (path) => journals.owns(path),
    transcriptPathFor: (cwd, sessionId) => journals.transcriptPathFor(cwd, sessionId),
  }
}

export function createAntigravityAdapter(deps: AntigravityAdapterDeps): ProviderAdapter {
  const { binary, exec, now, searchPath } = deps
  const shortLived = new ShortLivedAgy()
  return {
    id: 'antigravity',
    capabilities: PROVIDER_CAPABILITIES.antigravity,
    source: journalSource(deps.journals),
    screen: SCREEN_PROFILES.antigravity,
    launch: createAntigravityLaunch({ binary, exec, searchPath }),
    chat: createAntigravityChat(deps),
    conversations: createAntigravityConversations({ ...deps, shortLived }),
    accounts: null,
    oneShot: null,
    handover: null,
    usage: createAntigravityUsage({ binary, now, searchPath, run: shortLived.run(USAGE_TIMEOUT_MS) }),
    probe: createAntigravityProbe({ binary, searchPath, run: shortLived.run(VERSION_TIMEOUT_MS) }),
    close: () => shortLived.stop(),
  }
}
