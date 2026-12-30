import { describe, it, expect, afterEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import type { ProviderReadiness, ProvidersState } from '@shared/domain/provider'
import { PROVIDER_IDS } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { createFakeApiary, type FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { onSetUpAsked, useHelperReady, type HelperKind, type HelperReady } from '../../src/renderer/state/helperReady'

let root: Root | null = null
const stops: (() => void)[] = []
afterEach(() => {
  root?.unmount(); root = null; document.body.replaceChildren()
  for (const stop of stops.splice(0)) stop()
})

let seen: HelperReady | null = null

function Probe({ kind }: { kind: HelperKind }) {
  const helper = useHelperReady(kind)
  seen = helper
  return <p data-testid="probe">{helper.ready ? 'ready' : helper.reason}</p>
}

function mount(kind: HelperKind): FakeApiary {
  const fake = createFakeApiary()
  window.apiary = fake
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  root.render(<Probe kind={kind} />)
  return fake
}

const text = (): string => document.querySelector('[data-testid="probe"]')?.textContent ?? ''

const claudeIs = (readiness: ProviderReadiness): ProvidersState => ({
  defaultProvider: 'claude',
  providers: PROVIDER_IDS.map((id) => ({
    id, enabled: id === 'claude', readiness: id === 'claude' ? readiness : 'off',
    version: null, capabilities: PROVIDERS[id].capabilities, models: null,
  })),
})

const asked = (): string[] => {
  const sections: string[] = []
  stops.push(onSetUpAsked((section) => { sections.push(section) }))
  return sections
}

/** `ready` is also what shows before the store listens, and a push nobody hears is lost: its first read says it does. */
async function push(fake: FakeApiary, readiness: ProviderReadiness, shown: string): Promise<void> {
  await until(() => fake.callsTo('providersState').length === 1)
  expect(text()).toBe('ready')
  fake.emit('providersChanged', claudeIs(readiness))
  await until(() => text() === shown)
  expect(text()).toBe(shown)
}

describe('useHelperReady', () => {
  it.each(['utility', 'assistant'] as const)('says Claude was not found, for %s work', async (kind) => {
    await push(mount(kind), 'not-found', 'Claude was not found.')
    expect(seen).toMatchObject({ ready: false, reason: 'Claude was not found.' })
  })

  it.each(['ready', 'checking', 'signed-out'] as const)('never holds anything back while Claude is %s', async (readiness) => {
    const fake = mount('utility')
    await push(fake, 'not-found', 'Claude was not found.')
    fake.emit('providersChanged', claudeIs(readiness))
    await until(() => text() === 'ready')
    expect(seen).toEqual({ ready: true })
  })

  it('opens the settings that hold Claude’s path', async () => {
    await push(mount('assistant'), 'not-found', 'Claude was not found.')
    const sections = asked()
    if (seen?.ready !== false) throw new Error('expected not ready')
    seen.setUp()
    expect(sections).toEqual(['provider-claude'])
  })

  it('asks the latest one that can show Settings, and the one before it once that one is gone', async () => {
    await push(mount('utility'), 'not-found', 'Claude was not found.')
    const behind = asked()
    const dialog: string[] = []
    const closeDialog = onSetUpAsked((section) => { dialog.push(section) })
    if (seen?.ready !== false) throw new Error('expected not ready')
    seen.setUp()
    closeDialog()
    seen.setUp()
    expect([dialog.length, behind.length]).toEqual([1, 1])
  })
})
