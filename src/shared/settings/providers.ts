/** What a person chose about each provider: the `providers` and `defaultProvider` settings. */
import { isRecord } from '../guards'
import { isChatModel, type ChatModel } from '../domain/chat'
import type { ProviderId } from '../domain/ids'
import type { Guard } from '../ipc/guards'

export interface ProviderPrefs {
  enabled: boolean
  /** Always null for Claude, whose path is `claudeBin`. */
  binary: string | null
  defaultModel: ChatModel | null
}
export type ProviderPrefsMap = Record<ProviderId, ProviderPrefs>

export interface ProviderSettings {
  claudeBin: string | null
  providers: ProviderPrefsMap
  defaultProvider: ProviderId
}

export const DEFAULT_PROVIDER_PREFS: ProviderPrefsMap = {
  claude: { enabled: true, binary: null, defaultModel: null },
  antigravity: { enabled: false, binary: null, defaultModel: null },
  codex: { enabled: false, binary: null, defaultModel: null },
}

/** Loose on purpose: `cleanProviderPrefs` repairs, so one bad entry never drops the rest. */
export const isProviderPrefsMap: Guard<ProviderPrefsMap> = (v): v is ProviderPrefsMap => isRecord(v)

export function cleanProviderPrefs(raw: unknown, isAbsolutePath: (path: string) => boolean): ProviderPrefsMap {
  const clean = (id: ProviderId): ProviderPrefs => {
    const def = DEFAULT_PROVIDER_PREFS[id]
    const entry: unknown = isRecord(raw) ? raw[id] : undefined
    if (!isRecord(entry)) return def
    const { enabled, binary, defaultModel } = entry
    const path = typeof binary === 'string' && binary.length <= 4096 && isAbsolutePath(binary) ? binary : null
    return {
      enabled: id === 'claude' || enabled === true,
      binary: id === 'claude' ? null : path,
      defaultModel: isChatModel(defaultModel) ? defaultModel : null,
    }
  }
  return { claude: clean('claude'), antigravity: clean('antigravity'), codex: clean('codex') }
}
