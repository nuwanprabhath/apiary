import { errorMessage } from '@shared/errors'
import { PROVIDER_IDS, type ProviderId, type SessionId, type SessionProvider } from '@shared/domain/ids'
import { CAN_NOTHING, UNRECORDED_PROVIDER, type ProviderCapabilities, type ProviderInfo, type ProvidersState, type SessionStart } from '@shared/domain/provider'
import type { ChatModel, ChatPermissionMode } from '@shared/domain/chat'
import { notReadyText, PROVIDERS } from '@shared/providers'
import type { AgentSettings } from '@shared/settings/providerOptions'
import { ensurePrivateDir } from '../fs/atomicWrite'
import { log } from '../log/logger'
import { narrowCapabilities } from './narrowCapabilities'
import type { ProviderAdapter, ProviderReport } from './types'

export interface ProviderRegistryDeps {
  adapters: Record<ProviderId, ProviderAdapter>
  settings: () => AgentSettings
  /** The providers that can be switched on here: those with a chat or a terminal. */
  selectable: ReadonlySet<ProviderId>
  /** The stored session's provider; null when the store does not know it. */
  providerOf: (sessionId: SessionId) => SessionProvider | null
  /** Told the new state after each report. */
  changed: (state: ProvidersState) => void
}

/** What was seen of the program at `path`. */
interface Seen { path: string | null; report: ProviderReport }
interface Look { path: string | null; done: Promise<void> }

/** The only way the rest of main reaches a provider, and the one holder of what is known about each. */
export class ProviderRegistry {
  /** Invalidated by the provider's path: what is so of one program says nothing of another. */
  private readonly reports = new Map<ProviderId, Seen>()
  /** The looks under way. Invalidated by the provider's path: at another one, a new look replaces it. */
  private readonly looking = new Map<ProviderId, Look>()
  constructor(private readonly deps: ProviderRegistryDeps) {}

  get(id: ProviderId): ProviderAdapter { return this.deps.adapters[id] }

  /** What can be done with `id` now: what its adapter declares, less what its running program said it cannot. */
  capabilities(id: SessionProvider): ProviderCapabilities {
    if (id === 'unknown') return CAN_NOTHING
    const declared = this.get(id).capabilities
    const reported = this.seen(id)?.capabilities
    return reported === undefined ? declared : narrowCapabilities(declared, reported)
  }

  /** Every adapter, switched on or not: a provider's sessions stay listed when it is off. */
  all(): ProviderAdapter[] { return PROVIDER_IDS.map((id) => this.deps.adapters[id]) }

  /**
   * The journal folders of the providers that can be switched on here, made if missing: a watcher
   * never sees a folder that appears after it started. A program's own folder is its own to make.
   */
  journalDirs(): string[] {
    return this.all().flatMap(({ id, journal, source }) => {
      if (journal === null || source === null || !this.isSelectable(id)) return []
      ensurePrivateDir(source.watchDir)
      return [source.watchDir]
    })
  }

  /** Apiary closes: no provider's short-lived process is left when this resolves. */
  async close(): Promise<void> { await Promise.all(this.all().map(async (a) => { await a.close?.() })) }

  isSelectable(id: ProviderId): boolean { return this.deps.selectable.has(id) }

  isEnabled(id: ProviderId): boolean {
    return PROVIDERS[id].alwaysOn || (this.isSelectable(id) && this.deps.settings().providers[id].enabled)
  }

  /**
   * `known` is what the tab or pty was opened with. A session with no row yet is a new Claude one;
   * null for one of an agent this build does not know, which nothing here may start (`requireAgent`).
   */
  ofSession(sessionId: SessionId, known: ProviderId | null = null): ProviderAdapter | null {
    const id = known ?? this.deps.providerOf(sessionId) ?? UNRECORDED_PROVIDER
    return id === 'unknown' ? null : this.get(id)
  }

  forStart(start: SessionStart = {}): ProviderAdapter {
    const id = start.provider ?? this.defaultProvider()
    this.requireEnabled(id)
    return this.get(id)
  }

  requireEnabled(id: ProviderId): void {
    if (!this.isEnabled(id)) throw new Error(notReadyText(id, 'off'))
  }

  /** Refuses a program that is still not there on a second look: its terminal would close before a word was read. */
  async requireFound(id: ProviderId): Promise<void> {
    if (this.seen(id)?.readiness !== 'not-found') return
    await this.probe(id)
    if (this.seen(id)?.readiness === 'not-found') throw new Error(notReadyText(id, 'not-found'))
  }

  /** The model the person wants new chats of `id` in; null for the program's own choice. */
  defaultModel(id: ProviderId): ChatModel | null { return this.deps.settings().providers[id].defaultModel }

  /** The permission mode the person wants chats of `id` to start in; null for the program's own. */
  defaultMode(id: ProviderId): ChatPermissionMode | null { return this.deps.settings().providerOptions[id]?.defaultMode ?? null }

  private seen(id: ProviderId): ProviderReport | undefined {
    const seen = this.reports.get(id)
    return seen?.path === this.programPath(id) ? seen.report : undefined
  }

  /** A probe or an engine says what it saw, `signed-out` for one. */
  report(id: ProviderId, seen: ProviderReport): void {
    this.reports.set(id, { path: this.programPath(id), report: { ...this.seen(id), ...seen } })
    this.deps.changed(this.state())
  }

  /** Where the person says its program is; null to find it on the login shell's `PATH`. */
  programPath(id: ProviderId): string | null {
    return this.deps.settings().providers[id].binary
  }

  /**
   * Looks for the program and reports what is there. Asked again during a look at the same path, it is
   * that look. `afterFailure`: a look sees no sign-in, so it must not clear a `signed-out`.
   */
  probe(id: ProviderId, afterFailure = false): Promise<void> {
    if (!this.isSelectable(id)) return Promise.resolve()
    const path = this.programPath(id)
    const running = this.looking.get(id)
    if (running !== undefined && running.path === path) return running.done
    const look: Look = { path, done: Promise.resolve() }
    this.looking.set(id, look)
    if (this.reports.has(id) && this.seen(id) === undefined) this.deps.changed(this.state())
    // A look at a newer path answers instead.
    const isCurrent = (): boolean => this.looking.get(id) === look && this.looking.delete(id)
    // An adapter that throws at once is a failed look too.
    look.done = new Promise<Awaited<ReturnType<ProviderAdapter['probe']>>>((resolve) => { resolve(this.get(id).probe()) }).then((found) => {
      if (!isCurrent()) return
      const stillOut = afterFailure && found.readiness === 'ready' && this.seen(id)?.readiness === 'signed-out'
      this.report(id, stillOut ? { version: found.version } : found)
    }, (e: unknown) => {
      if (!isCurrent()) return
      log.warn('app', 'could not look for a program', { provider: id, error: errorMessage(e) })
      // Never left on `checking`: it may start, and a real start says what is wrong.
      if (this.seen(id)?.readiness === undefined) this.report(id, { readiness: 'ready' })
    })
    return look.done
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
    const seen = this.seen(id)
    const enabled = this.isEnabled(id)
    const readiness = !this.isSelectable(id) ? 'not-available' : enabled ? seen?.readiness ?? 'checking' : 'off'
    return { id, enabled, readiness, version: seen?.version ?? null, capabilities: this.capabilities(id), models: seen?.models ?? null }
  }
}
