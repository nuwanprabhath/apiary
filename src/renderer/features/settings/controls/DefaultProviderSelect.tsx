import type { JSX } from 'react'
import { isProviderId } from '@shared/domain/ids'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import { useProviders } from '../../../state/providersStore'
import { fireAndForget } from '../../../ui/fireAndForget'
import type { ProviderEdit } from './providerSwitch'

export function DefaultProviderSelect({ edit, name }: { edit: ProviderEdit; name?: string }): JSX.Element {
  const usable = useProviders().providers.filter((p) => p.enabled)
  return (
    <select
      className="theme-model" data-testid="provider-default" aria-label={name} value={edit.draft.defaultProvider}
      onChange={(e) => {
        const picked = e.target.value
        if (!isProviderId(picked)) return
        edit.setNote(null)
        fireAndForget(edit.save({ defaultProvider: picked }), 'app')
      }}
    >
      {usable.map((p) => <option key={p.id} value={p.id}>{PROVIDER_TEXT[p.id].label}</option>)}
    </select>
  )
}
