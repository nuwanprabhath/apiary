import type { JSX } from 'react'
import type { ProviderId } from '@shared/domain/ids'

/** Each provider's own outline, so badges differ without colour, which means status here. */
const OUTLINES: Record<ProviderId, JSX.Element> = {
  claude: <rect data-outline="square" x="1" y="1" width="16" height="16" rx="2" />,
  antigravity: <circle data-outline="circle" cx="9" cy="9" r="8.25" />,
  codex: <polygon data-outline="hexagon" points="5,1.25 13,1.25 17.5,9 13,16.75 5,16.75 0.5,9" />,
}

export function ProviderBadgeIcon({ provider, letters }: { provider: ProviderId; letters: string }): JSX.Element {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      {OUTLINES[provider]}
      <text x="9" y="9">{letters}</text>
    </svg>
  )
}
