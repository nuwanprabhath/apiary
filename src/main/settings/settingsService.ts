import { isAbsolute } from 'node:path'
import type { AppSettingsPayload } from '@shared/domain/settings'
import type { LibraryPatch } from '@shared/libraryState'
import { cleanProviderOptions, withShownDefault } from '@shared/settings/providerOptions'
import { cleanProviderPrefs, putBackUnknownProviders, setAsideUnknownProviders, type UnknownProviders } from '@shared/settings/providers'
import type { JsonStore } from '../fs/jsonStore'
import { type AppSettings, createSettingsStore, saveSettings, mergeSettingsPayload } from '../settings'

/** A broken provider entry is repaired alone; a default that is off, hidden or unknown is one that can start. */
const repairProviders = (settings: AppSettings): AppSettings => withShownDefault({
  ...settings,
  providers: cleanProviderPrefs(settings.providers, isAbsolute),
  providerOptions: cleanProviderOptions(settings.providerOptions),
})

/**
 * Owns the in-memory `AppSettings` for the whole app. It reads the file once at construction
 * (migrating and writing back) and keeps the result as its one source of truth; every mutation
 * goes through `patch`/`applyPayload`, which update the in-memory copy and the file together, then
 * notify subscribers. A service that cares about a field calls `onChange` and reacts to it.
 */
export class SettingsService {
  private current: AppSettings
  private readonly listeners = new Set<(next: AppSettings, prev: AppSettings) => void>()

  private readonly store: JsonStore<AppSettings>

  /** What this launch's read of an older settings.json held for keys that moved to the library state. */
  private moved: LibraryPatch = {}

  /** A newer Apiary's provider choices: written back with every save, never part of `current`. */
  private readonly aside: UnknownProviders

  constructor(file: string) {
    this.store = createSettingsStore(file, (moved) => { this.moved = moved })
    const { known, aside } = setAsideUnknownProviders(this.store.load())
    this.aside = aside
    this.current = repairProviders(known)
    // Written straight back, so a migration applied on read is recorded; otherwise it would be
    // re-applied on every launch, undoing a later deliberate change.
    this.persist()
  }

  /**
   * Values the settings file held for keys that now belong to the library state (`hideToolCallIo`),
   * read on the launch that migrated it to version 2. The migration is written straight back, so
   * this is non-empty on that one launch only; the container hands it to `LibraryStateService`.
   */
  movedToLibrary(): LibraryPatch {
    return this.moved
  }

  get(): Readonly<AppSettings> {
    return this.current
  }

  /** A direct, main-only patch (window bounds, the update-skip version) — atomic write, then
   *  notify. Renderer-originated changes go through `applyPayload` instead, which validates. */
  patch(p: Partial<AppSettings>): void {
    this.commit({ ...this.current, ...p })
  }

  /**
   * Merges a settings payload arriving over IPC (see `mergeSettingsPayload`'s own doc comment for
   * why a missing field must mean "unchanged"), persists the result, and notifies subscribers.
   * Returns the merged settings so the caller (the `settingsSet` handler) can read back what was
   * actually applied, e.g. to decide whether `autoImportAll` was just switched on.
   */
  applyPayload(next: Partial<AppSettingsPayload>, knownPluginIds: ReadonlySet<string>): AppSettings {
    this.commit(repairProviders(mergeSettingsPayload(this.current, next, knownPluginIds)))
    return this.current
  }

  /** Notified after every `patch`/`applyPayload`. Returns an unsubscribe function. */
  onChange(fn: (next: AppSettings, prev: AppSettings) => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private commit(next: AppSettings): void {
    const prev = this.current
    this.current = next
    // A window sends back the default it was shown, so only a different one is the person's pick.
    if (next.defaultProvider !== prev.defaultProvider) this.aside.defaultProvider = null
    this.persist()
    for (const fn of this.listeners) fn(this.current, prev)
  }

  private persist(): void {
    saveSettings(this.store, putBackUnknownProviders(this.current, this.aside))
  }
}
