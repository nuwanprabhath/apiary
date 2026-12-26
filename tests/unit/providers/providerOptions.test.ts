import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { cleanProviderOptions, effective, startMenuAgents, type ProviderOptionsMap } from '@shared/settings/providerOptions'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { INSTANT_SETTINGS, SETTINGS } from '@shared/settings/schema'
import { SettingsService } from '../../../src/main/settings/settingsService'
import { SETTINGS_VERSION } from '../../../src/main/settings'

const HIDDEN = { showInStartMenus: false }

describe('what one agent has of its own', () => {
  it('is a machine setting that saves at once, empty at first', () => {
    expect(SETTINGS.providerOptions).toMatchObject({ scope: 'machine', default: {} })
    expect(INSTANT_SETTINGS).toContain('providerOptions')
  })

  it('keeps what it can use and drops the rest, value by value', () => {
    expect(cleanProviderOptions({
      claude: { defaultMode: 'plan', openAs: 'chat', newInChat: false, autoContinue: true, showInStartMenus: false },
      antigravity: { defaultMode: 'yolo', openAs: 'window', newInChat: 'yes', autoContinue: null, showInStartMenus: 0, extra: 1 },
      codex: 'nonsense',
      later: { openAs: 'chat' },
    })).toEqual({ claude: { defaultMode: 'plan', openAs: 'chat', newInChat: false, autoContinue: true, showInStartMenus: false } })
    for (const damaged of [null, 'x', [], 3]) expect(cleanProviderOptions(damaged)).toEqual({})
  })

  it('wins over the choice for all agents, a "no" of its own too', () => {
    const settings = {
      transcriptChat: true, newSessionsInChat: true, autoContinue: false,
      providerOptions: { antigravity: { openAs: 'terminal', newInChat: false, autoContinue: true } } satisfies ProviderOptionsMap,
    }
    expect((['openAs', 'newInChat', 'autoContinue'] as const).map((k) => effective(settings, 'antigravity', k))).toEqual(['terminal', false, true])
    for (const provider of ['claude', 'unknown'] as const) {
      expect((['openAs', 'newInChat', 'autoContinue'] as const).map((k) => effective(settings, provider, k))).toEqual(['chat', true, false])
    }
    expect(effective({ ...settings, transcriptChat: false }, 'claude', 'openAs')).toBe('terminal')
  })
})

describe('the agents a start menu offers', () => {
  const on: ProviderId[] = ['claude', 'antigravity']
  it('are those switched on and not hidden, Claude like any other', () => {
    expect(startMenuAgents(on, {})).toEqual(on)
    expect(startMenuAgents(on, { claude: HIDDEN })).toEqual(['antigravity'])
    expect(startMenuAgents(on, { antigravity: HIDDEN, codex: { showInStartMenus: true } })).toEqual(['claude'])
  })

  it('are never none', () => {
    expect(startMenuAgents(on, { claude: HIDDEN, antigravity: HIDDEN })).toEqual(['claude'])
    expect(startMenuAgents(['claude'], { claude: HIDDEN })).toEqual(['claude'])
  })
})

describe('the stored settings', () => {
  let dir: string
  const file = () => join(dir, 'settings.json')
  const agy = { enabled: true, binary: null, defaultModel: null }
  const opened = (stored: object) => {
    writeFileSync(file(), JSON.stringify({ schemaVersion: SETTINGS_VERSION, ...stored }))
    return new SettingsService(file())
  }
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-provider-options-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('keep a newer Apiary\'s agent when an option of a known one is saved', () => {
    const later = { openAs: 'terminal', somethingNew: [1] }
    const service = opened({ providerOptions: { later, claude: { openAs: 'maybe' } } })
    expect(service.get().providerOptions).toEqual({})
    service.applyPayload({ providerOptions: { antigravity: HIDDEN } }, new Set())
    expect((JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>).providerOptions).toEqual({ antigravity: HIDDEN, later })
  })

  it('hiding the default moves the default to a shown agent', () => {
    const service = opened({ providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: agy } })
    service.applyPayload({ providerOptions: { claude: HIDDEN } }, new Set())
    expect(service.get().defaultProvider).toBe('antigravity')
    // Showing it again changes no choice.
    service.applyPayload({ providerOptions: {} }, new Set())
    expect(service.get().defaultProvider).toBe('antigravity')
    service.applyPayload({ providerOptions: { antigravity: HIDDEN } }, new Set())
    expect(service.get().defaultProvider).toBe('claude')
  })

  it('switching off the only shown agent brings the hidden one back as the default, and keeps the choice', () => {
    const service = opened({ providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: agy }, providerOptions: { claude: HIDDEN }, defaultProvider: 'antigravity' })
    service.applyPayload({ providers: DEFAULT_PROVIDER_PREFS }, new Set())
    expect(service.get()).toMatchObject({ defaultProvider: 'claude', providerOptions: { claude: HIDDEN } })
  })
})

/**
 * The agents each settings version knows. An older Apiary drops what it does not know, and backs the file up only
 * for a newer version, so the agents of a released version never change; one not released yet can still take more.
 */
const AGENTS_AT: Record<number, readonly string[]> = {
  4: ['claude', 'antigravity', 'codex'],
  5: ['claude', 'antigravity', 'codex', 'opencode'],
}
it('the agents of a settings version are written down', () => {
  expect(AGENTS_AT[SETTINGS_VERSION], 'add the new agent to this version’s line in AGENTS_AT if no release has the version yet; else raise SETTINGS_VERSION (src/main/settings.ts) and add a line').toEqual([...PROVIDER_IDS])
})
