import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createSettingsStore, saveSettings, DEFAULT_SETTINGS, migrateSettings, SETTINGS_VERSION,
  clampRecentHours, mergeSettingsPayload,
} from '../../src/main/settings'
import { createPrivacyGate } from '../../src/main/privacy/privacyGate'
import { DEFAULT_PROVIDER_PREFS, type ProviderPrefsMap } from '@shared/settings/providers'
import { SettingsService } from '../../src/main/settings/settingsService'

let dir: string
const file = () => join(dir, 'settings.json')
const withClaude = (binary: string | null): ProviderPrefsMap => ({ ...DEFAULT_PROVIDER_PREFS, claude: { ...DEFAULT_PROVIDER_PREFS.claude, binary } })

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-settings-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('settings', () => {
  it('returns defaults when the file does not exist', () => {
    expect(createSettingsStore(file()).load()).toEqual(DEFAULT_SETTINGS)
  })

  it('round-trips values', () => {
    // Every field set to something other than its default would be a hand-list that has to be
    // edited whenever a setting is added; `settingsSchema.test.ts` covers every key. This checks
    // that the store keeps what it is given, main-only fields included.
    const stored = {
      ...DEFAULT_SETTINGS,
      providers: withClaude('/opt/claude'),
      autoImportAll: true,
      autoImportIntervalMinutes: 30,
      recentSectionHours: 12,
      terminalPathSegments: 3,
      terminalMinimalPrompt: false,
      plugins: { 'gitlab-mr': false },
      pluginSettings: { 'gitlab-mr': { targetBranch: 'dev/1.0.12' } },
      updateSkippedVersion: '1.9.0',
      logRetentionDays: 14,
      windowBounds: { x: 10, y: 20, width: 1200, height: 800 },
    }
    saveSettings(createSettingsStore(file()), stored)
    expect(createSettingsStore(file()).load()).toEqual(stored)
  })

  it('falls back to defaults on corrupt JSON', () => {
    writeFileSync(file(), '{ not json')
    expect(createSettingsStore(file()).load()).toEqual(DEFAULT_SETTINGS)
  })

  it('fills in missing keys from defaults', () => {
    writeFileSync(file(), JSON.stringify({ claudeBin: '/opt/claude' }))
    // Stated against the defaults themselves rather than a copy of them: a list of every field
    // has to be edited every time a setting is added, which makes an unrelated change look like
    // a failure and teaches whoever sees it to update the expectation without reading it.
    // A file with no version is an older install, so the v4 migration keeps its default-on GitLab
    // lookups as a migrated consent.
    expect(createSettingsStore(file()).load()).toEqual({
      ...DEFAULT_SETTINGS,
      providers: withClaude('/opt/claude'),
      privacyConsents: { gitlabLookups: { grantedAt: expect.any(Number) as number, source: 'migrated' } },
    })
  })

  it('includes new session-related fields in defaults', () => {
    expect(DEFAULT_SETTINGS.autoImportAll).toBe(false)
    expect(DEFAULT_SETTINGS.autoImportIntervalMinutes).toBe(null)
  })

  it('loads old settings files lacking new fields by filling in defaults', () => {
    // Simulate a v1 settings file that has no autoImportAll or autoImportIntervalMinutes.
    writeFileSync(file(), JSON.stringify({ claudeBin: '/opt/claude', windowBounds: null }))
    const loaded = createSettingsStore(file()).load()
    expect(loaded.autoImportAll).toBe(false)
    expect(loaded.autoImportIntervalMinutes).toBe(null)
    expect(loaded.providers.claude.binary).toBe('/opt/claude')
  })

  it('heals an already-bad recentSectionHours on load, since a missing-field fill-in would leave it alone', () => {
    // A hand-edited file, or one written by a build that didn't validate, persists whatever it
    // was given — filling in *missing* keys from defaults does nothing for a key that is present
    // but out of range, so loadSettings has to clamp it itself on every read.
    writeFileSync(file(), JSON.stringify({ recentSectionHours: 0 }))
    expect(createSettingsStore(file()).load().recentSectionHours).toBe(1)
  })
})

describe('saveSettings writes atomically (MAIN-16)', () => {
  it('leaves no temp file behind after a normal save', () => {
    saveSettings(createSettingsStore(file()), DEFAULT_SETTINGS)
    expect(readdirSync(dir)).toEqual(['settings.json'])
  })

  it('a crash between write and rename keeps the old file, rather than a truncated one', () => {
    saveSettings(createSettingsStore(file()), { ...DEFAULT_SETTINGS, providers: withClaude('/opt/claude') })
    // Simulate the write half of tmp+rename failing (e.g. a full disk) by making the directory
    // unwritable, so the temp file itself cannot be created.
    chmodSync(dir, 0o500)
    try {
      saveSettings(createSettingsStore(file()), { ...DEFAULT_SETTINGS, providers: withClaude('/opt/other') })
    } finally {
      chmodSync(dir, 0o700)
    }
    // The previous, valid settings are still there — never a half-written file that would read
    // back as corrupt (and then get silently replaced by defaults, per loadSettings's fallback).
    expect(createSettingsStore(file()).load().providers.claude.binary).toBe('/opt/claude')
    expect(readdirSync(dir)).toEqual(['settings.json'])
  })
})

describe('clampRecentHours', () => {
  it('floors zero up to the 1-hour minimum', () => {
    expect(clampRecentHours(0)).toBe(1)
  })

  it('floors a negative value up to the 1-hour minimum', () => {
    expect(clampRecentHours(-5)).toBe(1)
  })

  it('caps a value above the 168-hour maximum', () => {
    expect(clampRecentHours(200)).toBe(168)
  })

  it('rounds a fraction to the nearest whole hour', () => {
    expect(clampRecentHours(2.7)).toBe(3)
  })

  it('falls back to 1 for a non-numeric value', () => {
    expect(clampRecentHours('not a number')).toBe(1)
    expect(clampRecentHours(undefined)).toBe(1)
    expect(clampRecentHours(NaN)).toBe(1)
  })

  it('leaves an already-valid value unchanged', () => {
    expect(clampRecentHours(24)).toBe(24)
    expect(clampRecentHours(1)).toBe(1)
    expect(clampRecentHours(168)).toBe(168)
  })
})

describe('migrating a settings file written by an older version', () => {
  it('turns the prompt trim on, because a changed default could never have reached anyone', () => {
    // The app rewrites the whole settings file whenever its window is moved, so every existing
    // file already pins terminalShortenPath to the default of the day it was first written.
    const migrated = migrateSettings({ terminalShortenPath: false, terminalPathSegments: 2 })
    expect(migrated.terminalShortenPath).toBe(true)
    expect(migrated.terminalPathSegments).toBe(1)
  })

  it('leaves a trim the user switched on alone, including how many folders they chose', () => {
    const migrated = migrateSettings({ terminalShortenPath: true, terminalPathSegments: 3 })
    expect(migrated.terminalShortenPath).toBe(true)
    expect(migrated.terminalPathSegments).toBe(3)
  })

  it('leaves a segment count the user chose alone even with the trim off', () => {
    // Off with three folders set is a choice about both; only untouched values are changed.
    const migrated = migrateSettings({ terminalShortenPath: false, terminalPathSegments: 4 })
    expect(migrated.terminalShortenPath).toBe(false)
    expect(migrated.terminalPathSegments).toBe(4)
  })

  it('runs once: an already-migrated file is returned untouched', () => {
    const chosen = { schemaVersion: SETTINGS_VERSION, terminalShortenPath: false, terminalPathSegments: 2 }
    expect(migrateSettings(chosen)).toEqual(chosen)
  })

  it('stamps the version, so switching it back off afterwards sticks', () => {
    expect(migrateSettings({}).schemaVersion).toBe(SETTINGS_VERSION)
  })
})

describe('mergeSettingsPayload', () => {
  // The bug this guards against (CLAUDE.md "Settings arriving over IPC"): a renderer sending a
  // payload from a stale build omits a key the sender has never heard of, and assigning that
  // straight across writes `undefined` — which reads as falsy and, once serialised, as if the
  // field were never set at all. `next` is exercised as `Partial<AppSettingsPayload>`, matching
  // what actually arrives over IPC rather than the payload type's own (optimistic) full shape.
  const noPlugins = new Set<string>()

  it('leaves every field unchanged when the payload carries nothing at all', () => {
    expect(mergeSettingsPayload(DEFAULT_SETTINGS, {}, noPlugins)).toEqual(DEFAULT_SETTINGS)
  })

  it('a missing field leaves the current value alone, even a boolean current value of true', () => {
    const current = { ...DEFAULT_SETTINGS, searchChatContent: true }
    expect(mergeSettingsPayload(current, {}, noPlugins).searchChatContent).toBe(true)
  })

  it('an explicit false sticks, rather than being treated as missing', () => {
    const current = { ...DEFAULT_SETTINGS, searchChatContent: true }
    expect(mergeSettingsPayload(current, { searchChatContent: false }, noPlugins).searchChatContent).toBe(false)
  })

  it('a null program path sticks: it is a real value ("find it on PATH"), not a missing field', () => {
    const current = { ...DEFAULT_SETTINGS, providers: withClaude('/opt/claude') }
    expect(mergeSettingsPayload(current, { providers: withClaude(null) }, noPlugins).providers.claude.binary).toBe(null)
  })

  it('a program path stays put when the payload omits the providers altogether', () => {
    const current = { ...DEFAULT_SETTINGS, providers: withClaude('/opt/claude') }
    expect(mergeSettingsPayload(current, {}, noPlugins).providers.claude.binary).toBe('/opt/claude')
  })

  it('a program path that is not absolute, or is too long, is never kept (SEC-8)', () => {
    const current = { ...DEFAULT_SETTINGS, providers: withClaude('/opt/claude') }
    for (const path of ['claude', './claude', `/${'x'.repeat(4096)}`]) {
      expect(mergeSettingsPayload(current, { providers: withClaude(path) }, noPlugins).providers.claude.binary).toBeNull()
    }
  })

  it('recentSectionHours is clamped when present, not just kept as sent', () => {
    expect(mergeSettingsPayload(DEFAULT_SETTINGS, { recentSectionHours: 0 }, noPlugins).recentSectionHours).toBe(1)
    expect(mergeSettingsPayload(DEFAULT_SETTINGS, { recentSectionHours: 999 }, noPlugins).recentSectionHours).toBe(168)
  })

  it('recentSectionHours stays put when the payload omits it, unclamped', () => {
    const current = { ...DEFAULT_SETTINGS, recentSectionHours: 12 }
    expect(mergeSettingsPayload(current, {}, noPlugins).recentSectionHours).toBe(12)
  })

  it('hideOldSessions is off at 30 days by default, and the days are clamped', () => {
    expect(DEFAULT_SETTINGS.hideOldSessionsEnabled).toBe(false)
    expect(DEFAULT_SETTINGS.hideOldSessionsDays).toBe(30)
    expect(mergeSettingsPayload(DEFAULT_SETTINGS, { hideOldSessionsDays: 0 }, noPlugins).hideOldSessionsDays).toBe(1)
    expect(mergeSettingsPayload(DEFAULT_SETTINGS, { hideOldSessionsDays: 99999 }, noPlugins).hideOldSessionsDays).toBe(3650)
  })

  it('an old settings file without hideOldSessions gets the defaults', () => {
    writeFileSync(file(), JSON.stringify({ recentSectionHours: 5 }))
    const loaded = createSettingsStore(file()).load()
    expect(loaded.hideOldSessionsEnabled).toBe(false)
    expect(loaded.hideOldSessionsDays).toBe(30)
  })

  it('pluginSettings drops an id this build does not know about (SEC-8)', () => {
    const merged = mergeSettingsPayload(
      DEFAULT_SETTINGS,
      { pluginSettings: { known: { a: 1 }, unknown: { b: 2 } } },
      new Set(['known']),
    )
    expect(merged.pluginSettings).toEqual({ known: { a: 1 } })
  })

  it('pluginSettings drops a value that is not a string, number or boolean (SEC-8)', () => {
    const merged = mergeSettingsPayload(
      DEFAULT_SETTINGS,
      { pluginSettings: { known: { good: 'x', bad: { nested: true } as unknown as string } } },
      new Set(['known']),
    )
    expect(merged.pluginSettings).toEqual({ known: { good: 'x' } })
  })

  it('applies every field the payload does carry, alongside the ones it omits', () => {
    const merged = mergeSettingsPayload(DEFAULT_SETTINGS, {
      autoImportAll: true,
      plugins: { 'gitlab-mr': false },
      logRetentionDays: 30,
    }, noPlugins)
    expect(merged.autoImportAll).toBe(true)
    expect(merged.plugins).toEqual({ 'gitlab-mr': false })
    expect(merged.logRetentionDays).toBe(30)
    // Untouched fields keep the current settings' values.
    expect(merged.terminalMinimalPrompt).toBe(DEFAULT_SETTINGS.terminalMinimalPrompt)
  })
})

describe('terminalMinimalPrompt', () => {
  it('defaults on, including for an existing settings file that has never stored it', () => {
    expect(DEFAULT_SETTINGS.terminalMinimalPrompt).toBe(true)
    writeFileSync(file(), JSON.stringify({ schemaVersion: SETTINGS_VERSION, terminalShortenPath: true, terminalPathSegments: 1 }))
    expect(createSettingsStore(file()).load().terminalMinimalPrompt).toBe(true)
  })
})

describe('settings file versions', () => {
  it('stores its version as schemaVersion, and backs up a file from a newer Apiary before rewriting it', () => {
    writeFileSync(file(), JSON.stringify({ schemaVersion: SETTINGS_VERSION + 1, logRetentionDays: 14, futureSetting: true }))
    const store = createSettingsStore(file())
    const loaded = store.load()
    expect(loaded.logRetentionDays).toBe(14)
    saveSettings(store, loaded)
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toMatchObject({ schemaVersion: SETTINGS_VERSION })
    expect(JSON.parse(readFileSync(`${file()}.v${String(SETTINGS_VERSION + 1)}.bak`, 'utf8'))).toMatchObject({ futureSetting: true })
  })

  it('falls back to defaults for JSON that is not an object', () => {
    writeFileSync(file(), 'null')
    expect(createSettingsStore(file()).load()).toEqual(DEFAULT_SETTINGS)
  })
})
describe('the old answer about reading Claude Code\'s token', () => {
  const stored = (over: Record<string, unknown>): void => {
    writeFileSync(file(), JSON.stringify({ schemaVersion: SETTINGS_VERSION, ...over }))
  }

  it('allows the usage meter when it was Allow, and is gone from the file at the next write', () => {
    stored({ claudeUsageConsent: 'granted', gdprStrictMode: true })
    const loaded = createSettingsStore(file()).load()
    expect(loaded).not.toHaveProperty('claudeUsageConsent')
    expect(loaded.privacyConsents).toEqual({ claudeUsage: { grantedAt: expect.any(Number) as number, source: 'migrated' } })
    saveSettings(createSettingsStore(file()), loaded)
    expect(readFileSync(file(), 'utf8')).not.toContain('claudeUsageConsent')
  })

  it('allows nothing when it was anything else, and "Don\'t allow" keeps the meter off', () => {
    for (const answer of ['declined', 'unknown', true, null]) {
      stored({ claudeUsageConsent: answer, plugins: { 'claude-usage': false } })
      const loaded = createSettingsStore(file()).load()
      expect(loaded).not.toHaveProperty('claudeUsageConsent')
      expect(loaded.privacyConsents).toEqual({})
      expect(loaded.plugins['claude-usage']).toBe(false)
    }
  })

  it('leaves the other consents and a newer answer for the meter as they are', () => {
    const privacyConsents = { claudeUsage: { grantedAt: 5, source: 'user' }, gitlabLookups: { grantedAt: 7, source: 'user' } }
    stored({ claudeUsageConsent: 'granted', privacyConsents })
    expect(createSettingsStore(file()).load().privacyConsents).toEqual(privacyConsents)
  })

  it('does not allow the meter again at the next start once the person withdrew it', async () => {
    stored({ claudeUsageConsent: 'granted', gdprStrictMode: true })
    const gate = createPrivacyGate(new SettingsService(file()))
    expect(gate.allows('claudeUsage')).toBe(true)
    await gate.revoke('claudeUsage')
    expect(createPrivacyGate(new SettingsService(file())).allows('claudeUsage')).toBe(false)
  })
})

describe('linuxXWayland (schema version 3)', () => {
  it('is off by default', () => {
    expect(DEFAULT_SETTINGS.linuxXWayland).toBe(false)
  })
  it('is turned off once for a file written at an older version', () => {
    expect(migrateSettings({ schemaVersion: 2, linuxXWayland: true }).linuxXWayland).toBe(false)
    expect(migrateSettings({ linuxXWayland: true }).linuxXWayland).toBe(false)
  })
  it('stays on in a file already at the new version', () => {
    expect(migrateSettings({ schemaVersion: SETTINGS_VERSION, linuxXWayland: true }).linuxXWayland).toBe(true)
  })
})
