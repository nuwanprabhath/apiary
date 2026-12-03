import type { JSX } from 'react'

/**
 * Scout's compass, drawn to read at 15px on the orb's dark disc: an ember honeycomb cell (a
 * pointy-top hexagon with a darker rim and a highlight on its upper left), a dark face with three
 * small ticks and a brighter north tick (`.compass-north`, which CSS lights when it has found
 * something), and a two-tone needle (`.compass-needle`, its own group so CSS can turn it about the
 * hub) drawn pointing north. The colours are the `--resident-*` tokens.
 */
export function CompassIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg className={className} viewBox="0 0 24 24" width="15" height="15" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 1.6 21 6.8v10.4L12 22.4 3 17.2V6.8Z" fill="var(--resident-ember)" stroke="var(--resident-ember-deep)" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5 8.1 12 4" stroke="var(--resident-ember-hi)" strokeOpacity="0.8" strokeWidth="1.1" strokeLinecap="round" fill="none" />
      <circle cx="12" cy="12" r="7.4" fill="var(--resident-night)" stroke="var(--resident-ember-deep)" strokeWidth="0.9" />
      <path className="compass-north" d="M12 5.2v1.6" stroke="var(--resident-ember-hi)" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M18.8 12h-1.2M12 18.8v-1.2M5.2 12h1.2" stroke="var(--resident-ember)" strokeOpacity="0.75" strokeWidth="0.9" strokeLinecap="round" />
      <g className="compass-needle">
        <path d="M12 6.4 14.1 12H9.9Z" fill="var(--resident-gold-hi)" />
        <path d="M12 17.6 9.9 12h4.2Z" fill="var(--resident-ember)" />
      </g>
      <circle cx="12" cy="12" r="1.2" fill="var(--resident-ink)" stroke="var(--resident-gold-hi)" strokeWidth="0.5" />
    </svg>
  )
}
