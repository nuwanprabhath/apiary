import { SECTIONS } from '../../src/renderer/features/settings/registry'
import type { FakeApiary } from './fakeApiary'
import { providersState, type Changes } from './providersKit'

/** The sections the nav lists for these agents: one that is not available has no page of its own. */
export function listedSections(changes: Changes): typeof SECTIONS {
  const { providers } = providersState(changes)
  return SECTIONS.filter((s) => s.agent === undefined || providers.some((p) => p.id === s.agent && p.readiness !== 'not-available'))
}

/** Every switch on, so the controls that appear only with another setting are drawn too. */
export function everySwitchOn(fake: FakeApiary, defaults: Record<string, { default: unknown }>): void {
  for (const [key, def] of Object.entries(defaults)) {
    if (typeof def.default === 'boolean') (fake.state.settings as unknown as Record<string, unknown>)[key] = true
  }
  fake.state.settings.autoImportIntervalMinutes = 5
}
