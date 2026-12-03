import type { JSX, ReactNode } from 'react'

/** One labelled line of a reference card. */
export function CardRow({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="hover-card-row reference-card-row">
      <span className="hover-card-label">{label}</span>
      <span className="reference-card-value">{children}</span>
    </div>
  )
}
