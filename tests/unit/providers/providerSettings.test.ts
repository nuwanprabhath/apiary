import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { cleanProviderPrefs, DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { INSTANT_SETTINGS, pickPayload, SETTINGS } from '@shared/settings/schema'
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
    write({ schemaVersion: SETTINGS_VERSION, logRetentionDays: 14 })
    const settings = new SettingsService(file()).get()
    expect(settings.providers).toEqual(DEFAULT_PROVIDER_PREFS)
    expect(settings.defaultProvider).toBe('claude')
    expect(onDisk()).toMatchObject({ schemaVersion: SETTINGS_VERSION, logRetentionDays: 14 })
  })

  it('repairs a broken entry on load without losing the others', () => {
    write({ schemaVersion: SETTINGS_VERSION, providers: { antigravity: on, codex: 'nonsense' }, defaultProvider: 'nobody' })
    const settings = new SettingsService(file()).get()
    expect(settings.providers).toEqual({ ...DEFAULT_PROVIDER_PREFS, antigravity: on })
    expect(settings.defaultProvider).toBe('claude')
  })

  it('cannot switch Claude off, keeps its path like any other, and drops a relative path', () => {
    const cleaned = cleanProviderPrefs({
      claude: { enabled: false, binary: ' /opt/claude ', defaultModel: null },
      antigravity: { enabled: true, binary: 'agy', defaultModel: '--bad' },
    }, isAbsolute)
    expect(cleaned.claude).toEqual({ enabled: true, binary: '/opt/claude', defaultModel: null })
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

describe('settings written by a newer Apiary', () => {
  const later = { enabled: true, binary: '/opt/later', defaultModel: 'large', somethingNew: [1] }
  const newer = {
    schemaVersion: SETTINGS_VERSION,
    providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: on, later },
    providerOptions: { claude: { openAs: 'chat' }, later: { openAs: 'terminal' } },
    defaultProvider: 'later',
  }
  const expectKept = () => {
    expect(onDisk().providers).toEqual(newer.providers)
    expect(onDisk().providerOptions).toEqual(newer.providerOptions)
    expect(onDisk().defaultProvider).toBe('later')
  }
  const optionsInUse = (service: SettingsService) => (service.get() as unknown as Record<string, unknown>).providerOptions

  it('stay in the file at launch, and are not used', () => {
    write(newer)
    const service = new SettingsService(file())
    expectKept()
    expect(service.get().providers).toEqual({ ...DEFAULT_PROVIDER_PREFS, antigravity: on })
    expect(service.get().defaultProvider).toBe('claude')
    expect(optionsInUse(service)).toEqual({ claude: { openAs: 'chat' } })
    expect(JSON.stringify(pickPayload(service.get()))).not.toContain('later')
  })

  it('stay through a dialog save, an instant setting, a main-only patch and the next launch', () => {
    write(newer)
    const service = new SettingsService(file())
    // The dialog sends back everything it was shown, the stand-in default included.
    service.applyPayload(pickPayload(service.get()), new Set())
    expectKept()
    service.applyPayload({ providers: service.get().providers }, new Set())
    expectKept()
    service.patch({ updateSkippedVersion: '9.9.9' })
    expectKept()
    expect(new SettingsService(file()).get().defaultProvider).toBe('claude')
    expectKept()
  })

  it('stay through a migration', () => {
    write({ ...newer, schemaVersion: 2 })
    new SettingsService(file())
    expect(onDisk().schemaVersion).toBe(SETTINGS_VERSION)
    expectKept()
  })

  it('give up their default only when the person picks another', () => {
    write(newer)
    const service = new SettingsService(file())
    service.applyPayload({ defaultProvider: 'antigravity' }, new Set())
    expect(onDisk().defaultProvider).toBe('antigravity')
    service.applyPayload({ defaultProvider: 'claude' }, new Set())
    expect(new SettingsService(file()).get().defaultProvider).toBe('claude')
    expect(onDisk().defaultProvider).toBe('claude')
    expect(onDisk().providers).toEqual(newer.providers)
  })
})
