import type { JSX } from 'react'
import type { AgentBadge, BadgeOutline } from '@shared/providers'

const OUTLINES: Record<BadgeOutline, JSX.Element> = {
  square: <rect data-outline="square" x="1" y="1" width="16" height="16" rx="2" />,
  circle: <circle data-outline="circle" cx="9" cy="9" r="8.25" />,
  hexagon: <polygon data-outline="hexagon" points="5,1.25 13,1.25 17.5,9 13,16.75 5,16.75 0.5,9" />,
  shield: <polygon data-outline="shield" points="0.75,1 17.25,1 17.25,11 9,17.25 0.75,11" />,
  dashed: <rect data-outline="dashed" x="1" y="1" width="16" height="16" rx="8" strokeDasharray="2.5 2" />,
}

export function ProviderBadgeIcon({ outline, letters }: AgentBadge): JSX.Element {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      {OUTLINES[outline]}
      <text x="9" y="9">{letters}</text>
    </svg>
  )
}
