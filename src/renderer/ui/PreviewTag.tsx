import type { JSX } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'

/** What a preview agent carries beside its name wherever it can be chosen; undefined for a released one. */
export const previewTag = (provider: ProviderId): string | undefined => (PROVIDERS[provider].status === 'preview' ? 'Preview' : undefined)

export function PreviewTag({ provider }: { provider: ProviderId }): JSX.Element | null {
  const tag = previewTag(provider)
  return tag === undefined ? null : <span className="provider-preview">{tag}</span>
}
