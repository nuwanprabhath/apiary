import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { cleanProviderPrefs, DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { INSTANT_SETTINGS, SETTINGS } from '@shared/settings/schema'
import { SettingsService } from '../../../src/main/settings/settingsService'
import { SETTINGS_VERSION } from '../../../src/main/settings'

let dir: string
const file = () => join(dir, 'settings.json')
const onDisk = () => JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>
const write = (value: object) => { writeFileSync(file(), JSON.stringify(value)) }
const on = { enabled: true, binary: '/opt/agy', defaultModel: 'gemini-pro' }

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-provider-settings-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('provider settings', () => {
  it('are two machine settings that save at once', () => {
    expect(SETTINGS.providers.scope).toBe('machine')
    expect(SETTINGS.defaultProvider.scope).toBe('machine')
    expect(INSTANT_SETTINGS).toEqual(expect.arrayContaining(['providers', 'defaultProvider']))
  })

  it('a file without them gets the defaults, with no version bump and nothing else rewritten', () => {
    write({ schemaVersion: SETTINGS_VERSION, claudeBin: '/opt/claude' })
    const settings = new SettingsService(file()).get()
    expect(settings.providers).toEqual(DEFAULT_PROVIDER_PREFS)
    expect(settings.defaultProvider).toBe('claude')
    expect(onDisk()).toMatchObject({ schemaVersion: SETTINGS_VERSION, claudeBin: '/opt/claude' })
  })

  it('a downgraded and upgraded file keeps its values', () => {
    const providers = { ...DEFAULT_PROVIDER_PREFS, antigravity: on }
    write({ schemaVersion: SETTINGS_VERSION, providers, defaultProvider: 'antigravity' })
    // An older Apiary spreads the stored object over its own defaults, so it writes these back.
    const older = new SettingsService(file())
    older.applyPayload({ autoImportAll: true }, new Set())
    const again = new SettingsService(file()).get()
    expect(again.providers).toEqual(providers)
    expect(again.defaultProvider).toBe('antigravity')
  })

  it('repairs a broken entry on load without losing the others', () => {
    write({ schemaVersion: SETTINGS_VERSION, providers: { antigravity: on, codex: 'nonsense' }, defaultProvider: 'nobody' })
    const settings = new SettingsService(file()).get()
    expect(settings.providers).toEqual({ ...DEFAULT_PROVIDER_PREFS, antigravity: on })
    expect(settings.defaultProvider).toBe('claude')
  })

  it('cannot switch Claude off or give it a second path, and drops a relative path', () => {
    const cleaned = cleanProviderPrefs({
      claude: { enabled: false, binary: '/opt/claude', defaultModel: null },
      antigravity: { enabled: true, binary: 'agy', defaultModel: '--bad' },
    }, isAbsolute)
    expect(cleaned.claude).toEqual({ enabled: true, binary: null, defaultModel: null })
    expect(cleaned.antigravity).toEqual({ enabled: true, binary: null, defaultModel: null })
  })

  it('falls back to Claude when the default provider is switched off', () => {
    const service = new SettingsService(file())
    service.applyPayload({ providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: on }, defaultProvider: 'antigravity' }, new Set())
    expect(service.get().defaultProvider).toBe('antigravity')
    service.applyPayload({ providers: DEFAULT_PROVIDER_PREFS }, new Set())
    expect(service.get().defaultProvider).toBe('claude')
    expect(onDisk().defaultProvider).toBe('claude')
  })
})
