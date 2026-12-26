import { PROVIDER_IDS, type ProviderId, type SessionId } from '@shared/domain/ids'
import { PROVIDER_TEXT, type ProviderInfo, type ProvidersState, type SessionStart } from '@shared/domain/provider'
import type { ChatModel } from '@shared/domain/chat'
import type { ProviderSettings } from '@shared/settings/providers'
import { ensurePrivateDir } from '../fs/atomicWrite'
import type { ProviderAdapter } from './types'

export type ProviderReport = Partial<Pick<ProviderInfo, 'readiness' | 'version' | 'capabilities' | 'models'>>

export interface ProviderRegistryDeps {
  adapters: Record<ProviderId, ProviderAdapter>
  settings: () => ProviderSettings
  /** `RELEASED_PROVIDERS`, or every provider in a development or test run that asks for them. */
  selectable: ReadonlySet<ProviderId>
  /** The stored session's provider; null when the store does not know it. */
  providerOf: (sessionId: SessionId) => ProviderId | null
  /** Told the new state after each report. */
  changed: (state: ProvidersState) => void
}

/** The only way the rest of main reaches a provider, and the one holder of what is known about each. */
export class ProviderRegistry {
  private readonly reports = new Map<ProviderId, ProviderReport>()
  constructor(private readonly deps: ProviderRegistryDeps) {}

  get(id: ProviderId): ProviderAdapter { return this.deps.adapters[id] }

  /** Every adapter, switched on or not: a provider's sessions stay listed when it is off. */
  all(): ProviderAdapter[] { return PROVIDER_IDS.map((id) => this.deps.adapters[id]) }

  /**
   * The journal folders of the providers that can be switched on here, made if missing: a watcher
   * never sees a folder that appears after it started. Claude's folder is Claude Code's to make.
   */
  journalDirs(): string[] {
    return PROVIDER_IDS.flatMap((id) => {
      const source = this.deps.adapters[id].source
      if (id === 'claude' || !this.deps.selectable.has(id) || source === null) return []
      ensurePrivateDir(source.watchDir)
      return [source.watchDir]
    })
  }

  /** Apiary closes: no provider's short-lived process is left when this resolves. */
  async close(): Promise<void> { await Promise.all(this.all().map(async (a) => { await a.close?.() })) }

  isEnabled(id: ProviderId): boolean {
    return id === 'claude' || (this.deps.selectable.has(id) && this.deps.settings().providers[id].enabled)
  }

  /**
   * `known` is what the tab or pty was opened with. Only a session nobody knows is a new Claude one:
   * a stored row of a provider this build does not know also reads as null here, and starting it is
   * refused before it gets this far (`ProviderStore.isUnknownProvider`).
   */
  ofSession(sessionId: SessionId, known: ProviderId | null = null): ProviderAdapter {
    return this.get(known ?? this.deps.providerOf(sessionId) ?? 'claude')
  }

  forStart(start: SessionStart = {}): ProviderAdapter {
    const id = start.provider ?? this.defaultProvider()
    this.requireEnabled(id)
    return this.get(id)
  }

  requireEnabled(id: ProviderId): void {
    if (!this.isEnabled(id)) throw new Error(`${PROVIDER_TEXT[id].label} is switched off in Settings → Providers`)
  }

  /** The model the person wants new chats of `id` in; null for the program's own choice. */
  defaultModel(id: ProviderId): ChatModel | null { return this.deps.settings().providers[id].defaultModel }

  /** A probe or an engine says what it saw, `signed-out` for one. */
  report(id: ProviderId, seen: ProviderReport): void {
    this.reports.set(id, { ...this.reports.get(id), ...seen })
    this.deps.changed(this.state())
  }

  state(): ProvidersState {
    return { defaultProvider: this.defaultProvider(), providers: PROVIDER_IDS.map((id) => this.info(id)) }
  }

  /** The person's default, or Claude when a settings file names one that cannot start here. */
  private defaultProvider(): ProviderId {
    const chosen = this.deps.settings().defaultProvider
    return this.isEnabled(chosen) ? chosen : 'claude'
  }

  private info(id: ProviderId): ProviderInfo {
    const seen = this.reports.get(id)
    const enabled = this.isEnabled(id)
    const readiness = !this.deps.selectable.has(id) ? 'not-available' : enabled ? seen?.readiness ?? 'ready' : 'off'
    return { id, enabled, readiness, version: seen?.version ?? null, capabilities: seen?.capabilities ?? this.get(id).capabilities, models: seen?.models ?? null }
  }
}
