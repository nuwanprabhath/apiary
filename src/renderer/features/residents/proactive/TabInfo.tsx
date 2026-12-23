import { type JSX, useState } from 'react'
import { InfoCard } from '../../../ui/InfoCard'
import { InfoIcon } from '../../../ui/icons/InfoIcon'

/** The one info button at the end of the tab row: what the tab in front is for, on hover, press or keyboard focus. */
export function TabInfo({ id, label, description }: { id: string; label: string; description: string }): JSX.Element {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const show = (el: HTMLElement): void => { setAnchor(el.getBoundingClientRect()) }
  const hide = (): void => { setAnchor(null) }
  return (
    <button
      type="button"
      className="resident-icon-btn proactive-tab-info"
      aria-label={`About ${label}`}
      aria-description={description}
      data-testid="proactive-tab-info"
      onClick={(e) => { show(e.currentTarget) }}
      onMouseEnter={(e) => { show(e.currentTarget) }}
      onMouseLeave={hide}
      onFocus={(e) => { show(e.currentTarget) }}
      onBlur={hide}
    >
      <InfoIcon />
      {anchor !== null && <InfoCard anchor={anchor} text={description} side="below" testId={`proactive-tab-info-${id}`} />}
    </button>
  )
}
