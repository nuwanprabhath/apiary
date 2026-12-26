import { isAbsolute, join } from 'node:path'
import type { AppSettingsPayload } from '@shared/domain/settings'
import { errorMessage } from '@shared/errors'
import { clamp, isFiniteNumber, isRecord } from '@shared/guards'
import { JsonStore } from './fs/jsonStore'
import { log } from './log/logger'
import type { WindowBounds } from './windows/windowBounds'
import { mergePayload } from '@shared/settings/schema'
import { DEFAULT_PROVIDER_PREFS, type ProviderPrefsMap } from '@shared/settings/providers'
import { loadResidents } from '@shared/settings/residents'
import { loadProactive } from '@shared/settings/proactiveSettings'
import { DEFAULT_SETTINGS_PAYLOAD } from '@shared/settingsDefaults'
import type { LibraryPatch } from '@shared/libraryState'
import { cleanPrivacyConsents, type PrivacyConsents, type PrivacyFeature } from '@shared/domain/privacy'
import { MR_DESK_KIND, REGENT_KIND } from '@shared/domain/residents'

/**
 * The shape of the stored file, bumped when an existing one needs adjusting as it is read.
 *
 * A changed default reaches nobody otherwise: `saveSettings` writes the whole object, so every
 * settings.json pins every field to its default on the day it was first written.
 *
 * An id that joins `PROVIDER_IDS` needs a version no released Apiary has: an older one drops what it does not know,
 * and backs the file up first only when its version is newer. So raise it only when this version is already released.
 */
export const SETTINGS_VERSION = 5

/**
 * The full stored shape: `AppSettingsPayload` (shared/domain/settings.ts) plus what only main
 * needs.
 */
export interface AppSettings extends AppSettingsPayload {
  /** Which migrations have already been applied. Absent in files written before this existed. */
  schemaVersion: number
  /** A version the user chose to skip; the next release is offered as normal. */
  updateSkippedVersion: string | null
  windowBounds: WindowBounds | null
}

export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS_PAYLOAD,
  schemaVersion: SETTINGS_VERSION,
  updateSkippedVersion: null,
  windowBounds: null,
}

/**
 * Clamps a Recent-window hour count to 1..168 where it is persisted, not only in the dialog. A
 * stale renderer, devtools or a hand-edited settings.json can hand over 0, a fraction or a
 * non-number; at `<= 0` `selectRecent` admits nothing and Recent stays empty for good, since
 * `loadSettings` only fills in *missing* fields. Takes `unknown` for that reason.
 */
export function clampRecentHours(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return isFiniteNumber(n) && n >= 1 ? clamp(Math.round(n), 1, 168) : 1
}

/**
 * Brings a stored settings file up to date as it is read.
 *
 * Version 3 turns `linuxXWayland` off for everyone once: through XWayland a late key release made
 * keys repeat on their own. A person who turns it on afterwards keeps it.
 *
 * Version 1 turns the prompt trim on at one folder; a migration, because `terminalShortenPath:
 * false` is already written down everywhere. It only touches values still exactly the old defaults.
 */
export function migrateSettings(raw: Partial<AppSettings>, now: number = Date.now()): Partial<AppSettings> {
  const from = raw.schemaVersion ?? 0
  if (from >= SETTINGS_VERSION) return raw
  const moved = withoutMoved(from < 1 ? migrateToV1(raw) : raw)
  const v3 = from < 3 ? { ...moved, linuxXWayland: false } : moved
  const v4 = from < 4 ? migrateToV4(v3, now) : v3
  return { ...migrateToV5(v4), schemaVersion: SETTINGS_VERSION }
}

/**
 * Version 4 turns strict privacy mode on for everyone. A feature the person had already switched
 * on themselves keeps running, recorded as a `migrated` consent: an enabled Regent digests and runs
 * cycles, an enabled MR desk runs cycles, and the GitLab plugin (on by default) keeps looking up
 * merge requests unless it was switched off. Slack's consent is converted by the Slack container, since `slack.json` is its own file.
 */
export function migrateToV4(raw: Partial<AppSettings>, now: number): Partial<AppSettings> {
  const enabledKinds = new Set(Array.isArray(raw.residents) ? raw.residents.filter((r) => isRecord(r) && r.enabled === true).map((r) => r.kind) : [])
  const wanted: PrivacyFeature[] = []
  if (enabledKinds.has(REGENT_KIND)) wanted.push('backgroundDigest', 'residentCycles')
  if (enabledKinds.has(MR_DESK_KIND)) wanted.push('residentCycles')
  if (!(isRecord(raw.plugins) && raw.plugins['gitlab-mr'] === false)) wanted.push('gitlabLookups')
  const consents: PrivacyConsents = cleanPrivacyConsents(raw.privacyConsents)
  for (const feature of wanted) consents[feature] ??= { source: 'migrated', grantedAt: now }
  return { ...raw, gdprStrictMode: raw.gdprStrictMode ?? true, privacyConsents: consents }
}

/**
 * Version 5 moved `claudeBin`, the path of `claude`, to `providers.claude.binary`, where every provider's is. A path
 * that can be used there already wins; what cannot be used is repaired with the rest of the map (`cleanProviderPrefs`).
 */
function migrateToV5(raw: Partial<AppSettings>): Partial<AppSettings> {
  const { claudeBin, ...rest }: Partial<AppSettings> & { claudeBin?: unknown } = raw
  const path = typeof claudeBin === 'string' ? claudeBin.trim() : ''
  const stored: unknown = rest.providers
  const providers: ProviderPrefsMap = isRecord(stored) ? { ...DEFAULT_PROVIDER_PREFS, ...stored } : DEFAULT_PROVIDER_PREFS
  const claude: ProviderPrefsMap['claude'] = isRecord(providers.claude) ? providers.claude : DEFAULT_PROVIDER_PREFS.claude
  const held: unknown = claude.binary
  if (path === '' || (typeof held === 'string' && isAbsolute(held.trim()))) return rest
  return { ...rest, providers: { ...providers, claude: { ...claude, binary: path } } }
}

function migrateToV1(raw: Partial<AppSettings>): Partial<AppSettings> {
  const chose = raw.terminalShortenPath === true
    || (raw.terminalPathSegments !== undefined && raw.terminalPathSegments !== 2)
  return chose ? raw : { ...raw, terminalShortenPath: true, terminalPathSegments: 1 }
}

/**
 * Version 2 moved `hideToolCallIo` into the library state (`shared/libraryState.ts`): it says how
 * this machine's chats are shown, so a remote window must read the work machine's. The key is
 * dropped here; `movedSettings` is what the library state is given in its place.
 */
const MOVED_TO_LIBRARY = ['hideToolCallIo'] as const

function withoutMoved(raw: Partial<AppSettings>): Partial<AppSettings> {
  const out: Record<string, unknown> = { ...raw }
  for (const key of MOVED_TO_LIBRARY) delete out[key]
  return out
}

/**
 * `claudeUsageConsent` was the answer to one question, whether the usage meter may ask Anthropic for the plan's
 * limits. An Allow holds for the `claudeUsage` consent too: same purpose, same recipient, less sent. The key itself is
 * dropped, so a consent withdrawn later is not given back at the next start.
 */
function withoutOldUsageAnswer(raw: Partial<AppSettings>, now: number = Date.now()): Partial<AppSettings> {
  const { claudeUsageConsent, ...rest }: Partial<AppSettings> & { claudeUsageConsent?: unknown } = raw
  if (claudeUsageConsent !== 'granted') return rest
  const consents = cleanPrivacyConsents(rest.privacyConsents)
  return { ...rest, privacyConsents: { ...consents, claudeUsage: consents.claudeUsage ?? { source: 'migrated', grantedAt: now } } }
}

/** The values a pre-2 settings file holds for keys that now live in the library state. */
function movedSettings(raw: unknown): LibraryPatch {
  if (!isRecord(raw) || (isFiniteNumber(raw.schemaVersion) && raw.schemaVersion >= 2)) return {}
  return typeof raw.hideToolCallIo === 'boolean' ? { hideToolCallIo: raw.hideToolCallIo } : {}
}

/**
 * The settings file as a `JsonStore`: `schemaVersion` is its version key, `migrateSettings` its
 * migration, and missing or corrupt settings give the defaults — they must never stop the app from
 * starting.
 */
/** The XWayland setting, read before anything starts: only Linux has it. */
export function linuxXWaylandWanted(userData: string): boolean {
  return process.platform === 'linux' && createSettingsStore(join(userData, 'settings.json')).load().linuxXWayland
}

export function createSettingsStore(file: string, onMoved?: (moved: LibraryPatch) => void): JsonStore<AppSettings> {
  return new JsonStore<AppSettings>({
    file,
    version: SETTINGS_VERSION,
    versionKey: 'schemaVersion',
    parse: (raw) => {
      onMoved?.(movedSettings(raw))
      if (!isRecord(raw)) return DEFAULT_SETTINGS
      const merged = { ...DEFAULT_SETTINGS, ...withoutOldUsageAnswer(migrateSettings(raw)) }
      // `migrateSettings`/the defaults spread only fill in *missing* fields — a present-but-invalid
      // one (a settings.json hand-edited or left over from a build that didn't validate) passes
      // straight through otherwise, so it is clamped here on every load, not only on write.
      return {
        ...merged,
        recentSectionHours: clampRecentHours(merged.recentSectionHours),
        residents: loadResidents(merged.residents),
        proactive: loadProactive(merged.proactive),
      }
    },
    fallback: () => DEFAULT_SETTINGS,
  })
}

/** Writes the settings; a read-only home directory must not crash the app, so a failure is logged. */
export function saveSettings(store: JsonStore<AppSettings>, settings: AppSettings): void {
  try {
    store.save(settings)
  } catch (e) {
    log.warn('settings', 'could not write settings', { error: errorMessage(e) })
  }
}

/**
 * Merges a settings payload arriving over IPC into the current settings: runs `mergePayload` over
 * the schema in `shared/settings/schema.ts` and keeps the main-only fields (`schemaVersion`,
 * `updateSkippedVersion`, `windowBounds`) from `current`.
 *
 * The renderer may be a different build, so the payload is treated as a `Partial`. **A missing
 * field means "leave it alone", never "off"** (see CLAUDE.md "Settings arriving over IPC").
 *
 * A field of the wrong type is dropped the same way and logged by key (never by value). A program
 * path that is not absolute becomes null (`cleanProviderPrefs`). `knownPluginIds` is passed in to keep this pure.
 */
export function mergeSettingsPayload(
  current: AppSettings,
  next: Partial<AppSettingsPayload>,
  knownPluginIds: ReadonlySet<string>,
): AppSettings {
  const { merged, rejected } = mergePayload(current, next, { knownPluginIds, isAbsolutePath: isAbsolute })
  if (rejected.length > 0) log.warn('settings', 'ignored invalid settings over IPC', { keys: rejected })
  return { ...current, ...merged }
}
