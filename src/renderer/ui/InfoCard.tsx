import { type JSX, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clampLeft, clampTop, POPOVER_GAP } from './popoverPlacement'

interface Props {
  /** The element the card describes, in viewport coordinates. */
  anchor: DOMRect
  text: string
  testId?: string
  /** Beside the anchor (a menu item) or under it (a tab). */
  side?: 'right' | 'below'
}

/**
 * A small card with one sentence, shown by the caller while its anchor is hovered or focused.
 * Portalled to the body so no scroll container or menu clips it; it never takes the pointer.
 */
export function InfoCard({ anchor, text, testId = 'info-card', side = 'right' }: Props): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect()
    if (rect === undefined) return
    const beside = side === 'right'
    const flip = beside && anchor.right + POPOVER_GAP + rect.width > window.innerWidth
    const left = beside ? (flip ? anchor.left - POPOVER_GAP - rect.width : anchor.right + POPOVER_GAP) : anchor.left
    setPos({
      left: clampLeft(left, rect.width),
      top: clampTop(beside ? anchor.top : anchor.bottom + POPOVER_GAP, rect.height),
    })
  }, [anchor, text, side])
  return createPortal(
    <div ref={ref} className="info-card" role="tooltip" data-testid={testId} style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>{text}</div>,
    document.body,
  )
}
