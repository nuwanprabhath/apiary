import type { JSX } from 'react'
import { isProviderId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { useStartMenuAgents } from '../../../state/startMenus'
import { fireAndForget } from '../../../ui/fireAndForget'
import type { ProviderEdit } from './providerSwitch'

export function DefaultProviderSelect({ edit, name }: { edit: ProviderEdit; name?: string }): JSX.Element {
  const offered = useStartMenuAgents()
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
      {offered.map((p) => <option key={p.id} value={p.id}>{PROVIDERS[p.id].text.label}</option>)}
    </select>
  )
}
