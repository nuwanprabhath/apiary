import type { JSX } from 'react'
import type { SessionProvider } from '@shared/domain/ids'
import { agentText } from '@shared/providers'
import { ProviderBadgeIcon } from './icons/ProviderBadgeIcon'

export function ProviderBadge({ provider }: { provider: SessionProvider }): JSX.Element {
  const { label, badge } = agentText(provider)
  return (
    <span className="provider-badge" role="img" aria-label={label} data-provider={provider}>
      <ProviderBadgeIcon {...badge} />
    </span>
  )
}
