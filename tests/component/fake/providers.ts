// The fake `providers` area: what main answers with only Claude switched on, so a draft can be made and
// no switch can happen. Pinned by tests/contract/clauses/providers.ts.
import type { ApiaryApi } from '@shared/api'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES, type ProviderReadiness, type ProvidersState } from '@shared/domain/provider'
import type { Env } from './state'

type ProvidersApi = Pick<ApiaryApi,
  'providersState' | 'providersProbe' | 'sessionHandover' | 'sessionHandoverNote' | 'sessionHandoverCancel' | 'sessionSwitchProvider'>

const READINESS = { claude: 'ready', antigravity: 'off', codex: 'not-available' } as const satisfies Record<ProviderId, ProviderReadiness>

export const FAKE_PROVIDERS: ProvidersState = {
  defaultProvider: 'claude',
  providers: PROVIDER_IDS.map((id) => ({
    id, enabled: id === 'claude', readiness: READINESS[id],
    version: null, capabilities: PROVIDER_CAPABILITIES[id], models: null,
  })),
}

export function providersApi({ emit, find }: Env): ProvidersApi {
  return {
    providersState: async () => FAKE_PROVIDERS,
    providersProbe: async (id) => {
      if (id === 'claude') emit('providersChanged', FAKE_PROVIDERS)
      return FAKE_PROVIDERS
    },
    sessionHandover: async (id) => {
      if (find(id) === undefined) throw new Error(`Unknown session: ${id}`)
      return { from: id, text: 'Where the conversation stands', carried: 'whole', writer: 'claude', noWriterReason: null }
    },
    // The fake runs no note writer: a request for one fails, which main answers rather than throws.
    sessionHandoverNote: async () => ({ ok: false, reason: 'failed' }),
    sessionHandoverCancel: async () => undefined,
    sessionSwitchProvider: async () => { throw new Error('Antigravity is switched off in Settings → Providers') },
  }
}
