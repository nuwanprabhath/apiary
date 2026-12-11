import { type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { parseForgeRefUrl, type ForgeRef, type ForgeRefDetails } from '@shared/domain/forgeRef'
import { forgeRefDetails } from '../../state/mentions'
import { HOVER_DELAY_MS } from '../../ui/HoverCard'
import { clampLeft, POPOVER_GAP, POPOVER_MARGIN } from '../../ui/popoverPlacement'
import { ReferenceCard } from './ReferenceCard'
import { CopyLink } from './CopyLink'

/** How long the card waits after the pointer leaves link or card, so it can cross the gap between them. */
const CLOSE_DELAY_MS = 250

interface Shown {
  url: string
  ref: ForgeRef
  /** The link itself: the card is placed against where it is now, so a scroll or resize carries it along. */
  anchor: HTMLAnchorElement
  /** Undefined while it is read; null when the forge could not say. */
  details: ForgeRefDetails | null | undefined
}

/** The issue or merge request link `target` is in, if any. */
function linkOf(target: EventTarget | null): { el: HTMLAnchorElement; ref: ForgeRef } | null {
  const el = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null
  const ref = el === null ? null : parseForgeRefUrl(el.href)
  return el === null || ref === null ? null : { el, ref }
}

/**
 * The link and its copy button together (the button floats just above the link, or below it), so a
 * card placed against this never covers the button.
 */
function linkAndCopyButton(link: HTMLAnchorElement): DOMRect {
  const a = link.getBoundingClientRect()
  const button = link.closest('.ref-link-wrap')?.querySelector('.ref-copy')
  if (button === null || button === undefined) return a
  const b = button.getBoundingClientRect()
  const top = Math.min(a.top, b.top)
  const bottom = Math.max(a.bottom, b.bottom)
  return new DOMRect(a.left, top, a.width, bottom - top)
}

/** Below the link, or above it when the window's bottom leaves no room. */
function place(anchor: DOMRect, box: DOMRect): { left: number; top: number } {
  const below = anchor.bottom + POPOVER_GAP
  const top = below + box.height + POPOVER_MARGIN <= window.innerHeight
    ? below
    : Math.max(POPOVER_MARGIN, anchor.top - POPOVER_GAP - box.height)
  return { left: clampLeft(anchor.left, box.width), top }
}

/**
 * The hover card for every link to an issue or merge request anywhere in the window (a `#12` or
 * `!34` Apiary linked, or a link Claude wrote): rest the pointer on one, or focus it, and what the
 * forge says about it shows without opening the browser.
 */
export function ReferencesView(): JSX.Element | null {
  const [shown, setShown] = useState<Shown | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  /** Bumped on every scroll or resize, so the card is placed again. */
  const [moves, setMoves] = useState(0)

  useEffect(() => {
    const later = (ms: number, run: () => void): void => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(run, ms)
    }
    const open = (el: HTMLAnchorElement, ref: ForgeRef): void => {
      later(HOVER_DELAY_MS, () => {
        const url = el.href
        setPos(null)
        setShown({ url, ref, anchor: el, details: undefined })
        void forgeRefDetails(url).then((details) => {
          setShown((s) => (s?.url === url ? { ...s, details } : s))
        })
      })
    }
    const onCard = (t: EventTarget | null): boolean => t instanceof Node && cardRef.current?.contains(t) === true
    const over = (e: Event): void => {
      if (onCard(e.target)) { window.clearTimeout(timer.current); return }
      const link = linkOf(e.target)
      if (link !== null) open(link.el, link.ref)
    }
    const out = (e: Event): void => {
      const to = (e as PointerEvent | FocusEvent).relatedTarget
      if (onCard(to) || (linkOf(e.target) !== null && linkOf(to)?.el === linkOf(e.target)?.el)) return
      if (linkOf(e.target) !== null || onCard(e.target)) later(CLOSE_DELAY_MS, () => { setShown(null) })
    }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { window.clearTimeout(timer.current); setShown(null) } }
    const moved = (): void => { setMoves((n) => n + 1) }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', out)
    document.addEventListener('focusin', over)
    document.addEventListener('focusout', out)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('focusin', over)
      document.removeEventListener('focusout', out)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
    }
  }, [])

  // Placed again when the details arrive and the card grows, and when the link moves; gone with the link.
  useLayoutEffect(() => {
    if (shown === null || cardRef.current === null) return
    const anchor = shown.anchor.getBoundingClientRect()
    if (!shown.anchor.isConnected || anchor.width === 0) { setShown(null); return }
    setPos(place(linkAndCopyButton(shown.anchor), cardRef.current.getBoundingClientRect()))
  }, [shown, moves])

  if (shown === null) return null
  return createPortal(
    <div
      ref={cardRef}
      className="hover-card reference-card"
      data-testid="reference-card"
      // Not a tooltip: a tooltip is never interactive, and the card has its Copy link button.
      role="group"
      aria-label="Issue or merge request details"
      data-popup=""
      style={pos === null ? { visibility: 'hidden', left: 0, top: 0 } : { left: pos.left, top: pos.top }}
    >
      <ReferenceCard refInfo={shown.ref} details={shown.details} />
      <CopyLink key={shown.url} url={shown.url} />
    </div>,
    document.body,
  )
}
