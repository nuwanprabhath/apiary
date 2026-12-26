/** What a person chose about each provider: the `providers` and `defaultProvider` settings. */
import { isRecord } from '../guards'
import type { ChatModel } from '../domain/chat'
import { isProviderId, type ProviderId } from '../domain/ids'
import { byProvider } from '../providers'
import { looksLikeModelOf } from '../providers/accepts'
import type { Guard } from '../ipc/guards'

export interface ProviderPrefs {
  enabled: boolean
  /** The full path of its program; null: found on the PATH. */
  binary: string | null
  defaultModel: ChatModel | null
}
export type ProviderPrefsMap = Record<ProviderId, ProviderPrefs>

export interface ProviderSettings {
  providers: ProviderPrefsMap
  defaultProvider: ProviderId
}

export const DEFAULT_PROVIDER_PREFS: ProviderPrefsMap = byProvider(({ alwaysOn }) => ({ enabled: alwaysOn, binary: null, defaultModel: null }))

/** Loose on purpose: `cleanProviderPrefs` repairs, so one bad entry never drops the rest. */
export const isProviderPrefsMap: Guard<ProviderPrefsMap> = (v): v is ProviderPrefsMap => isRecord(v)

export function cleanProviderPrefs(raw: unknown, isAbsolutePath: (path: string) => boolean): ProviderPrefsMap {
  return byProvider(({ id, alwaysOn }): ProviderPrefs => {
    const def = DEFAULT_PROVIDER_PREFS[id]
    const entry: unknown = isRecord(raw) ? raw[id] : undefined
    if (!isRecord(entry)) return def
    const { enabled, binary, defaultModel } = entry
    const path = typeof binary === 'string' ? binary.trim() : ''
    return {
      enabled: alwaysOn || enabled === true,
      // It is started, now and at every later launch: only a full path of a bounded length is kept.
      binary: path.length <= 4096 && isAbsolutePath(path) ? path : null,
      defaultModel: looksLikeModelOf(id, defaultModel) ? defaultModel : null,
    }
  })
}

/**
 * What a newer Apiary stored for providers this build does not know. Main holds it aside and writes it
 * back with every save: it is never used and never sent to a window.
 */
export interface UnknownProviders {
  providers: Record<string, unknown>
  providerOptions: Record<string, unknown>
  defaultProvider: string | null
}

/** The stored settings keyed by provider. Not in `providers`: a window's save replaces that whole map. */
const PROVIDER_MAPS = ['providers', 'providerOptions'] as const

const byProviderId = (map: Record<string, unknown>, known: boolean): Record<string, unknown> =>
  Object.fromEntries(Object.entries(map).filter(([id]) => isProviderId(id) === known))

/** Splits stored settings into what this build may use and what it only carries. */
export function setAsideUnknownProviders<T extends object>(stored: T): { known: T; aside: UnknownProviders } {
  const known: Record<string, unknown> = { ...stored } as Record<string, unknown>
  const aside: UnknownProviders = { providers: {}, providerOptions: {}, defaultProvider: null }
  for (const key of PROVIDER_MAPS) {
    const map = known[key]
    if (!isRecord(map)) continue
    known[key] = byProviderId(map, true)
    aside[key] = byProviderId(map, false)
  }
  const chosen = known.defaultProvider
  if (typeof chosen === 'string' && !isProviderId(chosen)) aside.defaultProvider = chosen
  return { known: known as T, aside }
}

/** The settings as they go to disk: what was set aside is back, the default too until it is dropped. */
export function putBackUnknownProviders<T extends object>(settings: T, aside: UnknownProviders): T {
  const out: Record<string, unknown> = { ...settings } as Record<string, unknown>
  for (const key of PROVIDER_MAPS) {
    const map = out[key]
    if (Object.keys(aside[key]).length > 0) out[key] = { ...(isRecord(map) ? map : {}), ...aside[key] }
  }
  if (aside.defaultProvider !== null) out.defaultProvider = aside.defaultProvider
  return out as T
}
