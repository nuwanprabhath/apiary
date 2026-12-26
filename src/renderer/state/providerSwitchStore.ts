/** The provider switch a person asked for, from whichever control, until the popup that draws it closes. */
import type { ProviderId, SessionId, SessionProvider } from '@shared/domain/ids'
import {
  canStart, type HandoverDraft, type HandoverNote, type ProviderInfo, type ProviderSwitch, type ProvidersState, type SwitchResult,
} from '@shared/domain/provider'
import { notReadyText, signInAsk } from '@shared/providers'
import { createLocalStore } from './createLocalStore'
import { background } from './policy'

export interface ProviderSwitchRequest {
  sessionId: SessionId
  to: ProviderId
  /** The note as it was when a switch failed, and why it did: the popup opens with both. */
  failed?: { text: string; error: string }
}

const requestStore = createLocalStore<ProviderSwitchRequest | null>(null)

export function requestProviderSwitch(sessionId: SessionId, to: ProviderId, failed?: ProviderSwitchRequest['failed']): void {
  requestStore.set({ sessionId, to, ...(failed === undefined ? {} : { failed }) })
}

export function closeProviderSwitch(): void {
  requestStore.set(null)
}

export function useProviderSwitchRequest(): ProviderSwitchRequest | null {
  return requestStore.useStore()
}

/** Why a session cannot be started in this provider, in words; undefined when it can. */
export function notReadyReason({ id, readiness }: Pick<ProviderInfo, 'id' | 'readiness'>): string | undefined {
  return canStart(readiness) ? undefined : notReadyText(id, readiness)
}

/** What to say beside an agent that can be started but was last seen signed out. */
export function signInHint({ id, readiness }: Pick<ProviderInfo, 'id' | 'readiness'>): string | undefined {
  return readiness === 'signed-out' ? `Signed out: ${signInAsk(id)}` : undefined
}

/** The switched-on providers, the default first. */
export function agentsOn({ defaultProvider, providers }: ProvidersState): ProviderInfo[] {
  const on = providers.filter((p) => p.enabled)
  return [...on.filter((p) => p.id === defaultProvider), ...on.filter((p) => p.id !== defaultProvider)]
}

/** The agents that can carry on a session of `from`; hiding one from the start menus is only about new sessions. */
export const switchTargets = (state: ProvidersState, from: SessionProvider): ProviderInfo[] =>
  (from === 'unknown' ? [] : agentsOn(state).filter((p) => p.id !== from && p.capabilities.chat !== null))

export const fetchHandoverDraft = (sessionId: SessionId): Promise<HandoverDraft> => window.apiary.sessionHandover(sessionId)
export const writeHandoverNote = (sessionId: SessionId): Promise<HandoverNote> => window.apiary.sessionHandoverNote(sessionId)
export function cancelHandover(sessionId: SessionId): void {
  background(window.apiary.sessionHandoverCancel(sessionId), 'chat')
}
export const switchProvider = (sessionId: SessionId, to: ProviderSwitch): Promise<SwitchResult> =>
  window.apiary.sessionSwitchProvider(sessionId, to)
