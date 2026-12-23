import type { JSX } from 'react'

/** The ring a `[data-glow]` element wears (styles/05-ui.css), laid over its border. */
export function BorderGlow(): JSX.Element {
  return <span className="border-glow" aria-hidden="true"><span className="border-glow-beam" /></span>
}
