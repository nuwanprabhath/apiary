import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PROVIDER_PREFS, type ProviderPrefsMap } from '@shared/settings/providers'
import { SettingsService } from '../../src/main/settings/settingsService'

/** Written by v2.0.0's own `SettingsService`, with a path to claude, Antigravity on and the merge-request consent withdrawn. */
const V2 = JSON.parse(readFileSync(join(__dirname, '../fixtures/settings/v2.0.0.json'), 'utf8')) as Record<string, unknown> & { providers: ProviderPrefsMap }
/** What it says of each agent, and for one it did not have yet, what a fresh install has. */
const V2_PROVIDERS: ProviderPrefsMap = { ...DEFAULT_PROVIDER_PREFS, ...V2.providers }
const CLAUDE = '/opt/claude/bin/claude'

let dir: string
const file = () => join(dir, 'settings.json')
const onDisk = () => JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>
/** What the app holds after starting on `stored`. */
const opened = (stored: Record<string, unknown>) => {
  writeFileSync(file(), JSON.stringify(stored))
  return new SettingsService(file()).get()
}
const withClaude = (claude: unknown) => ({ ...V2, providers: { ...V2.providers, claude } })

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-settings-v5-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('settings v5: the path of claude is kept where every provider\'s is', () => {
  it('moves the path of a v2.0.0 file and changes nothing else', () => {
    const settings = opened(V2)
    const { claudeBin: _moved, claudeUsageConsent: _dropped, ...rest } = V2
    const expected = {
      ...rest, schemaVersion: 5, providerOptions: {},
      providers: { ...V2_PROVIDERS, claude: { enabled: true, binary: CLAUDE, defaultModel: 'opus' } },
    }
    expect(settings).toEqual(expected)
    expect(onDisk()).toEqual(expected)
  })

  it('keeps the moved path at the next start, and a path cleared after it stays cleared', () => {
    opened(V2)
    const service = new SettingsService(file())
    expect(service.get().providers.claude.binary).toBe(CLAUDE)
    service.applyPayload({ providers: { ...service.get().providers, claude: { enabled: true, binary: null, defaultModel: null } } }, new Set())
    expect(new SettingsService(file()).get().providers.claude.binary).toBeNull()
  })

  it.each([['null', null], ['missing', undefined], ['empty', ''], ['blank', '  '], ['a number', 42]])('a file whose path is %s finds claude on the PATH', (_name, claudeBin) => {
    expect(opened({ ...V2, claudeBin }).providers).toEqual(V2_PROVIDERS)
    expect(onDisk()).not.toHaveProperty('claudeBin')
  })

  it('a path already in the new place wins over the old one', () => {
    expect(opened(withClaude({ enabled: true, binary: '/new/claude', defaultModel: null })).providers.claude.binary).toBe('/new/claude')
    expect(onDisk()).not.toHaveProperty('claudeBin')
  })

  it('an empty or blank path in the new place is filled, and both are trimmed', () => {
    expect(opened({ ...withClaude({ enabled: true, binary: ' ', defaultModel: null }), claudeBin: ` ${CLAUDE}\n` }).providers.claude.binary).toBe(CLAUDE)
    expect(opened(withClaude({ enabled: true, binary: ' /new/claude ', defaultModel: null })).providers.claude.binary).toBe('/new/claude')
  })

  it.each([['the whole map', { ...V2, providers: 'nonsense' }], ['claude\'s entry', withClaude([])], ['no map', { ...V2, providers: undefined }]])('damage in %s loses neither the path nor the rest', (_name, stored) => {
    const settings = opened(stored)
    expect(settings.providers.claude).toEqual({ enabled: true, binary: CLAUDE, defaultModel: null })
    expect(settings.windowBounds).toEqual(V2.windowBounds)
  })

  it('keeps the entry of a provider this build does not know', () => {
    const later = { enabled: true, binary: '/opt/later', defaultModel: null }
    opened({ ...V2, providers: { ...V2.providers, later } })
    expect(onDisk().providers).toMatchObject({ later, claude: { binary: CLAUDE } })
  })

  it('does not run an older migration again: a withdrawn consent stays withdrawn', () => {
    expect(opened({ ...V2, gdprStrictMode: false }).privacyConsents).toEqual({})
  })
})
