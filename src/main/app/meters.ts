/** The agents' usage meters: a loop over the descriptors that declare one. */
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import type { PrivacyFeature } from '@shared/domain/privacy'
import { PROVIDERS } from '@shared/providers'
import type { ProviderRegistry } from '../providers/registry'
import type { StatusBarPlugin } from '../statusBar/types'
import { createUsageMeter } from '../statusBar/usageMeter/plugin'
import type { PrivacyGate } from './privacyContainer'

/** Whether a meter may ask, from the consent its descriptor names. */
export interface MeterConsent {
  allowed: () => boolean
  onChanged: (listener: () => void) => () => void
}

export interface MetersInput {
  registry: Pick<ProviderRegistry, 'isSelectable' | 'isEnabled' | 'get'>
  /** What the person chose about the agents changed. */
  onChoicesChanged: (listener: () => void) => () => void
  /** Omitted in a test without settings: then everything is allowed. */
  gate: Pick<PrivacyGate, 'allows' | 'onChange'> | undefined
  /** An agent's own meter, in place of the one made from what its adapter reports. */
  own: Partial<Record<ProviderId, (consent: MeterConsent) => StatusBarPlugin>>
}

function consentOf(consent: PrivacyFeature | null, gate: MetersInput['gate']): MeterConsent {
  if (consent === null || gate === undefined) return { allowed: () => true, onChanged: () => () => {} }
  return { allowed: () => gate.allows(consent), onChanged: (listener) => gate.onChange(listener) }
}

/** In the agents' order. One that cannot be switched on here has none, so Settings does not list it. */
export function createMeters({ registry, onChoicesChanged, gate, own }: MetersInput): StatusBarPlugin[] {
  return PROVIDER_IDS.flatMap((id) => {
    const { fields, text: { label, command } } = PROVIDERS[id]
    const field = fields.find((f) => f.kind === 'meter')
    if (field === undefined || !registry.isSelectable(id)) return []
    const consent = consentOf(field.consent, gate)
    const make = own[id]
    if (make !== undefined) return [make(consent)]
    return [createUsageMeter({
      provider: id, pluginId: field.pluginId, label, command,
      isOn: () => registry.isEnabled(id) && consent.allowed(),
      read: () => registry.get(id).usage?.() ?? Promise.reject(new Error(`${label} reports no usage`)),
      onChanged: (listener) => {
        const offs = [onChoicesChanged(listener), consent.onChanged(listener)]
        return () => { for (const off of offs) off() }
      },
    })]
  })
}
