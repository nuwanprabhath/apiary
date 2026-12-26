/** What a person chose for one agent over the choices shared by all: the `providerOptions` setting. */
import { isRecord } from '../guards'
import { isChatPermissionMode, type ChatPermissionMode } from '../domain/chat'
import { PROVIDER_IDS, type ProviderId, type SessionProvider } from '../domain/ids'
import { UTILITY_PROVIDER } from '../domain/provider'
import type { Guard } from '../ipc/guards'
import type { OverrideKey } from '../providers/types'
import type { ProviderPrefsMap, ProviderSettings } from './providers'

/** An absent field means the same as for all agents. */
export interface ProviderOptions {
  /** The permission mode a chat starts in when none is picked for it; absent: the program's own. */
  defaultMode?: ChatPermissionMode
  openAs?: 'chat' | 'terminal'
  newInChat?: boolean
  autoContinue?: boolean
  /** Absent means shown. A hidden agent keeps its sessions, and its helper work. */
  showInStartMenus?: boolean
}
export type ProviderOptionsMap = Partial<Record<ProviderId, ProviderOptions>>

/** Everything a person chose about the agents. */
export interface AgentSettings extends ProviderSettings { providerOptions: ProviderOptionsMap }

/** Loose on purpose, as `isProviderPrefsMap` is: `cleanProviderOptions` repairs. */
export const isProviderOptionsMap: Guard<ProviderOptionsMap> = (v): v is ProviderOptionsMap => isRecord(v)

function cleanOptionsOfAgent({ defaultMode, openAs, newInChat, autoContinue, showInStartMenus }: Record<string, unknown>): ProviderOptions {
  return {
    ...(isChatPermissionMode(defaultMode) ? { defaultMode } : {}),
    ...(openAs === 'chat' || openAs === 'terminal' ? { openAs } : {}),
    ...(typeof newInChat === 'boolean' ? { newInChat } : {}),
    ...(typeof autoContinue === 'boolean' ? { autoContinue } : {}),
    ...(typeof showInStartMenus === 'boolean' ? { showInStartMenus } : {}),
  }
}

/** Drops each value that cannot be used, and every agent left with none, so nothing chosen is nothing stored. */
export function cleanProviderOptions(raw: unknown): ProviderOptionsMap {
  if (!isRecord(raw)) return {}
  return Object.fromEntries(PROVIDER_IDS.flatMap((id) => {
    const entry = raw[id]
    const options = isRecord(entry) ? cleanOptionsOfAgent(entry) : {}
    return Object.keys(options).length > 0 ? [[id, options]] : []
  }))
}

/** The choices for all agents, by the names one agent's own have. */
export interface SharedChoices {
  transcriptChat: boolean
  newSessionsInChat: boolean
  autoContinue: boolean
}
type Overridable = Required<Pick<ProviderOptions, OverrideKey>>

const SHARED: { [K in OverrideKey]: (settings: SharedChoices) => Overridable[K] } = {
  openAs: (s) => (s.transcriptChat ? 'chat' : 'terminal'),
  newInChat: (s) => s.newSessionsInChat,
  autoContinue: (s) => s.autoContinue,
}

/** What holds for sessions of `provider`: its own choice, else the one for all agents. */
export function effective<K extends OverrideKey>(
  settings: SharedChoices & { providerOptions: ProviderOptionsMap }, provider: SessionProvider, key: K,
): Overridable[K] {
  const own: Partial<Overridable> | undefined = provider === 'unknown' ? undefined : settings.providerOptions[provider]
  return own?.[key] ?? SHARED[key](settings)
}

/** Whether a new session of `provider` opens on its Chat tab. */
export const opensNewInChat = (settings: Parameters<typeof effective>[0], provider: SessionProvider): boolean =>
  effective(settings, provider, 'openAs') === 'chat' && effective(settings, provider, 'newInChat')

/**
 * The agents a start menu offers, of those switched on. Never none: with each of them hidden, as when the only
 * shown one was switched off, the first is offered. Ask it only where a session is started: a hidden agent's
 * sessions stay listed and can be resumed.
 */
export function startMenuAgents(on: readonly ProviderId[], options: ProviderOptionsMap): readonly ProviderId[] {
  const shown = on.filter((id) => options[id]?.showInStartMenus !== false)
  return shown.length > 0 ? shown : on.slice(0, 1)
}

/** The settings with a default the start menus offer: hiding or switching off the default moves it to one they do. */
export function withShownDefault<T extends { providers: ProviderPrefsMap; providerOptions: ProviderOptionsMap; defaultProvider: ProviderId }>(settings: T): T {
  const shown = startMenuAgents(PROVIDER_IDS.filter((id) => settings.providers[id].enabled), settings.providerOptions)
  return shown.includes(settings.defaultProvider) ? settings : { ...settings, defaultProvider: shown[0] ?? UTILITY_PROVIDER }
}
