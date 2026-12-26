import type { JSX } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import { ProviderBadgeIcon } from './icons/ProviderBadgeIcon'

/** Which agent a session belongs to: two letters in an outline, named by the provider. No vendor logo. */
export function ProviderBadge({ provider }: { provider: ProviderId }): JSX.Element {
  const { label, badge } = PROVIDER_TEXT[provider]
  return (
    <span className="provider-badge" role="img" aria-label={label} data-provider={provider}>
      <ProviderBadgeIcon provider={provider} letters={badge} />
    </span>
  )
}
