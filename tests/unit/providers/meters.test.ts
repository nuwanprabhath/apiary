import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import type { ProviderUsage } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import type { ProviderField } from '@shared/providers/types'
import { stays } from '../../fixtures/stays'
import { createMeters } from '../../../src/main/app/meters'
import { readLimits, usageWindows } from '../../../src/main/providers/codex/limits'
import type { ProviderRegistry } from '../../../src/main/providers/registry'
import type { StatusBarPlugin } from '../../../src/main/statusBar/types'

const own: StatusBarPlugin = { id: 'claude-usage', name: 'own', start: () => {}, stop: () => {}, items: () => [], refresh: () => Promise.resolve() }
const CODEX_FIELDS = PROVIDERS.codex.fields

afterEach(() => { PROVIDERS.codex.fields = CODEX_FIELDS })

/** Every agent there is declares a meter, so Codex's is taken away. */
function withoutMeter(): void {
  PROVIDERS.codex.fields = CODEX_FIELDS.filter((field) => field.kind !== 'meter')
}

/** Has Codex's meter wait for a consent, which its own descriptor does not ask for. */
function askFirst(consent: Extract<ProviderField, { kind: 'meter' }>['consent']): void {
  PROVIDERS.codex.fields = CODEX_FIELDS.map((field) => (field.kind === 'meter' ? { ...field, consent } : field))
}

function world({ selectable = [...PROVIDER_IDS], allowed = true }: { selectable?: ProviderId[]; allowed?: boolean } = {}) {
  const usage: ProviderUsage = { fetchedAtMs: Date.now(), windows: usageWindows(readLimits({ rateLimits: {
    limitId: 'codex', limitName: null, primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: null }, secondary: { usedPercent: 12, windowDurationMins: 10_080, resetsAt: null },
  } })) }
  const read = vi.fn(() => Promise.resolve(usage))
  const listeners = new Set<() => void>()
  const gate = { allows: vi.fn(() => allowed), onChange: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } } }
  const registry = {
    isSelectable: (id: ProviderId) => selectable.includes(id), isEnabled: () => true, get: () => ({ usage: read }),
  } as unknown as Pick<ProviderRegistry, 'isSelectable' | 'isEnabled' | 'get'>
  const plugins = createMeters({ registry, gate, onChoicesChanged: () => () => {}, own: { claude: () => own } })
  return { plugins, read, gate, allow: () => { allowed = true; for (const fn of listeners) fn() } }
}

describe('the meters of the agents', () => {
  it('are those the descriptors declare, in the agents’ order, under the ids people’s choices are kept by', () => {
    expect(world().plugins.map((p) => p.id)).toEqual(['claude-usage', 'antigravity-usage', 'codex-usage', 'opencode-usage'])
    expect(world().plugins[0]).toBe(own)
  })

  it('leave out an agent that declares none', () => {
    withoutMeter()
    expect(world().plugins.map((p) => p.id)).toEqual(['claude-usage', 'antigravity-usage', 'opencode-usage'])
  })

  it('say an agent\'s limits in its own words, named from its descriptor', async () => {
    const [, , codex] = world().plugins
    expect(codex).toMatchObject({ id: 'codex-usage', provider: 'codex', name: 'Codex usage' })
    codex?.start({ settings: () => ({}), changed: () => {} })
    await expect.poll(() => codex?.items()[0]?.text).toBe('5-hour 40%')
    expect(JSON.stringify([codex?.items(), codex?.description, await codex?.panel?.('usage')])).not.toMatch(/agy|Antigravity|Model group/)
    codex?.stop()
  })

  it('leave out an agent that cannot be switched on here', () => {
    expect(world({ selectable: ['claude'] }).plugins.map((p) => p.id)).toEqual(['claude-usage'])
  })

  it('read nothing until the consent the descriptor names is given', async () => {
    askFirst('claudeUsage')
    const { plugins, read, gate, allow } = world({ allowed: false })
    const codex = plugins[2]
    codex?.start({ settings: () => ({}), changed: () => {} })
    await stays(() => read.mock.calls.length === 0 && codex?.items().length === 0, 100, 'nothing read')
    expect(gate.allows).toHaveBeenCalledWith('claudeUsage')
    allow()
    await expect.poll(() => read.mock.calls.length).toBe(1)
    codex?.stop()
  })
})
