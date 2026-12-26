// The fake `providers` area, modelled on main's `ProviderRegistry` and `ProviderSwitchService`: what
// is switched on comes from the settings, and what a program is from the last look at what this
// machine has installed. Pinned by tests/contract/clauses/{providers,providersOn}.ts.
import type { ApiaryApi, AppSettingsPayload } from '@shared/api'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { canStart, UNKNOWN_AGENT_TEXT, type ProviderInfo, type ProvidersState } from '@shared/domain/provider'
import { notReadyText, PROVIDERS, switchedTitle } from '@shared/providers'
import { sessionTitle } from '@shared/sessionTitle'
import { AGY_VERSION } from '../../contract/world'
import type { Env, FakeChats, FakeSession } from './state'

/** What is known of a provider's program: what a look finds, or what was last seen of it. */
export type ProgramReport = Partial<Pick<ProviderInfo, 'readiness' | 'version' | 'models' | 'capabilities'>>

export interface ProviderWorld {
  settings: Pick<AppSettingsPayload, 'providers' | 'defaultProvider'>
  /** Main's last reports; none until a program has been looked for. */
  providerReports: Partial<Record<ProviderId, ProgramReport>>
}

/** What this machine has installed. Claude says no version of itself. */
export const installedPrograms = (): Record<ProviderId, ProgramReport> => ({
  claude: { readiness: 'ready', version: null },
  antigravity: { readiness: 'ready', version: AGY_VERSION },
  codex: { readiness: 'ready', version: null },
  opencode: { readiness: 'ready', version: null },
})

const capabilitiesSeen = (world: ProviderWorld, id: ProviderId): ProviderInfo['capabilities'] =>
  world.providerReports[id]?.capabilities ?? PROVIDERS[id].capabilities

/** As in main: one with neither a chat nor a terminal cannot be switched on. */
function isSelectable(world: ProviderWorld, id: ProviderId): boolean {
  const { chat, terminal } = capabilitiesSeen(world, id)
  return chat !== null || terminal !== null
}

const isEnabled = (world: ProviderWorld, id: ProviderId): boolean =>
  PROVIDERS[id].alwaysOn || (isSelectable(world, id) && world.settings.providers[id].enabled)

/** What main holds once it has looked after its start, as a window finds it. */
export const lookedAt = (): ProviderWorld['providerReports'] =>
  Object.fromEntries(PROVIDER_IDS.map((id) => [id, { readiness: 'ready' }]))

export function providersStateOf(world: ProviderWorld): ProvidersState {
  const chosen = world.settings.defaultProvider
  return {
    defaultProvider: isEnabled(world, chosen) ? chosen : 'claude',
    providers: PROVIDER_IDS.map((id) => {
      const seen = world.providerReports[id]
      const enabled = isEnabled(world, id)
      const available = isSelectable(world, id) && seen?.readiness !== 'not-available'
      return {
        id, enabled,
        readiness: !available ? 'not-available' : enabled ? seen?.readiness ?? 'checking' : 'off',
        version: seen?.version ?? null,
        capabilities: capabilitiesSeen(world, id),
        models: seen?.models ?? null,
      }
    }),
  }
}

export function requireEnabled(world: ProviderWorld, id: ProviderId): void {
  if (!isEnabled(world, id)) throw new Error(notReadyText(id, 'off'))
}

export const notFoundText = (id: ProviderId): string => notReadyText(id, 'not-found')

/** The agent a start would run. As main's `requireAgent`: one this build does not know has none. */
export function agentOf(session: Pick<FakeSession, 'provider'>): ProviderId {
  const provider = session.provider ?? 'claude'
  if (provider === 'unknown') throw new Error(UNKNOWN_AGENT_TEXT)
  return provider
}

type ProvidersApi = Pick<ApiaryApi,
  'providersState' | 'providersProbe' | 'sessionHandover' | 'sessionHandoverNote' | 'sessionHandoverCancel' | 'sessionSwitchProvider'>

export function providersApi(env: Env, chats: FakeChats): ProvidersApi {
  const { state, emit, find } = env
  const readiness = (id: ProviderId): ProviderInfo['readiness'] =>
    providersStateOf(state).providers.find((p) => p.id === id)?.readiness ?? 'not-available'
  const session = (id: string): FakeSession => {
    const found = find(id)
    if (found === undefined) throw new Error(`Unknown session: ${id}`)
    return found
  }
  const providerOf = (id: string): ProviderId => agentOf(session(id))

  return {
    providersState: async () => providersStateOf(state),
    providersProbe: async (id) => {
      if (readiness(id) !== 'not-available') {
        state.providerReports[id] = { ...state.providerReports[id], ...state.programs[id] }
        emit('providersChanged', providersStateOf(state))
      }
      return providersStateOf(state)
    },
    // Only Claude writes a note of its own.
    sessionHandover: async (id) => {
      const from = providerOf(id)
      const writes = from === 'claude'
      return { from: id, text: 'Where the conversation stands', carried: 'whole', writer: writes ? from : null, noWriterReason: writes ? null : 'unsupported' }
    },
    // The fake runs no note writer: a request for one fails, which main answers rather than throws.
    sessionHandoverNote: async (id) => {
      const from = find(id)?.provider
      return { ok: false, reason: from === undefined || from === 'unknown' || from === 'claude' ? 'failed' : 'unsupported' }
    },
    sessionHandoverCancel: async () => undefined,
    sessionSwitchProvider: async (id, to) => {
      const old = session(id)
      const from = providerOf(id)
      if (from === to.provider) throw new Error(`This chat is already with ${PROVIDERS[from].text.label}`)
      requireEnabled(state, to.provider)
      const ready = readiness(to.provider)
      if (!canStart(ready)) throw new Error(notReadyText(to.provider, ready))
      if (!to.stopOld && chats.busy(id)) throw new Error(`${PROVIDERS[from].text.label} is still working`)
      const info = env.newSession(old.projectPath, { provider: to.provider, surface: 'chat' })
      if (info.sessionId === null) throw new Error('The new chat has no session')
      const title = switchedTitle(from, to.provider, sessionTitle({ title: old.title, firstPrompt: null }))
      chats.link(info.sessionId, { continuedFrom: id, title })
      if (to.stopOld) await chats.stop(id)
      if (to.handover !== null && to.handover.trim() !== '') chats.take(info.sessionId, to.handover)
      emit('treeChanged', { sessions: null })
      return { session: info, unsentNote: null, error: null }
    },
  }
}
