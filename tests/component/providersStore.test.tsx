import { describe, it, expect, afterEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { PROVIDER_CAPABILITIES, type ProvidersState } from '@shared/domain/provider'
import { asSessionId } from '@shared/domain/ids'
import { createFakeApiary, type FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { useProviderInfo, useProviders, useSeveralProviders } from '../../src/renderer/state/providersStore'
import { closeProviderSwitch, requestProviderSwitch, useProviderSwitchRequest } from '../../src/renderer/state/providerSwitchStore'

const SESSION = asSessionId('33333333-3333-4333-8333-333333333333')

let root: Root | null = null
afterEach(() => { root?.unmount(); root = null; document.body.replaceChildren() })

function Probe() {
  const { defaultProvider } = useProviders()
  const antigravity = useProviderInfo('antigravity')
  const several = useSeveralProviders()
  const request = useProviderSwitchRequest()
  return <p data-testid="probe">{defaultProvider}|{antigravity.readiness}|{String(several)}|{request === null ? 'none' : request.to}</p>
}

function mount(): FakeApiary {
  const fake = createFakeApiary()
  window.apiary = fake
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  root.render(<Probe />)
  return fake
}

const text = (): string => document.querySelector('[data-testid="probe"]')?.textContent ?? ''

const BOTH_ON: ProvidersState = {
  defaultProvider: 'claude',
  providers: (['claude', 'antigravity', 'codex'] as const).map((id) => ({
    id, enabled: id !== 'codex', readiness: id === 'codex' ? 'off' : 'ready',
    version: null, capabilities: PROVIDER_CAPABILITIES[id], models: null,
  })),
}

describe('providersStore', () => {
  it('says a second provider is off until main says it is on', async () => {
    const fake = mount()
    await until(() => text() === 'claude|off|false|none')
    fake.emit('providersChanged', BOTH_ON)
    await until(() => text() === 'claude|ready|true|none')
    expect(text()).toBe('claude|ready|true|none')
  })
})

describe('providerSwitchStore', () => {
  it('holds the switch asked for until it is closed', async () => {
    mount()
    await until(() => text().endsWith('|none'))
    requestProviderSwitch(SESSION, 'antigravity')
    await until(() => text().endsWith('|antigravity'))
    closeProviderSwitch()
    await until(() => text().endsWith('|none'))
    expect(text().endsWith('|none')).toBe(true)
  })
})
