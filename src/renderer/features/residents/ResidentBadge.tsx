import { type CSSProperties, type DragEvent, type JSX, useEffect, useRef, useState } from 'react'
import { type ResidentAppearance, type ResidentGlyph, type ResidentPhase, type ResidentStatus, REGENT_KIND, WAITING_FOR_OK } from '@shared/domain/residents'
import { useResidents } from '../../state/residentsStore'
import { useResidentHistory } from '../../state/residentChat'
import { openOfferCount, useProactive } from '../../state/proactiveStore'
import { toggleResidentPopup, useResidentPopup } from '../../state/residentPopup'
import { readResidentSeen, writeResidentSeen } from '../../state/uiState'
import { useStatusBarSize } from '../../state/statusBarSize'
import { ContextMenu } from '../../ui/ContextMenu'
import { BeeIcon } from '../../ui/icons/BeeIcon'
import { CompassIcon } from '../../ui/icons/CompassIcon'
import { HoneypotIcon } from '../../ui/icons/HoneypotIcon'
import { useHoverCard } from '../../ui/useHoverCard'
import { useEscape } from '../../ui/useEscape'
import { useOutsideDismiss } from '../../ui/useOutsideDismiss'
import { moveResident } from '../../state/residentSettings'
import { startResidentReorder, stopResidentReorder, useResidentReorder } from '../../state/residentReorder'
import type { ContextMenuItem } from '../../ui/contextMenuItem'
import { ResidentHoverCard } from './ResidentHoverCard'
import { residentMenuItems, residentUpdate } from './residentMenu'
import { progressCount, progressPercent } from './residentCard'

const RESIDENT_GLYPHS: Record<ResidentGlyph, (props: { className?: string }) => JSX.Element> = {
  bee: BeeIcon, honeypot: HoneypotIcon, compass: CompassIcon,
}

/**
 * The resident's glyph in its haloed orb. The glyph, the halo's colours (`data-palette`, mapped to
 * the `--resident-tint*` variables in styles/36-residents.css) and the motion (`data-animation`)
 * come from the kind's appearance; the halo, the glow and the breathing are shared by every kind.
 * `phase` (`data-phase`) lets a glyph move differently for each kind of work.
 */
export function ResidentOrb({ state, appearance, phase = null, small = false }: {
  state: ResidentStatus['state']; appearance: ResidentAppearance; phase?: ResidentPhase | null; small?: boolean
}): JSX.Element {
  const Glyph = RESIDENT_GLYPHS[appearance.glyph]
  return (
    <span
      className="resident-orb"
      data-state={state}
      data-glyph={appearance.glyph}
      data-palette={appearance.palette}
      data-animation={appearance.animation}
      data-phase={phase ?? undefined}
      data-size={small ? 'sm' : undefined}
      aria-hidden="true"
    >
      <Glyph className="resident-glyph" />
      {state === 'asleep' && <span className="resident-z">z</span>}
    </span>
  )
}

/**
 * Whether an assistant message arrived that the person has not seen in the popup. The id of the
 * newest message seen is kept per resident in `uiState`, and moved on while the popup shows it.
 */
function useUnread(residentId: string, open: boolean): boolean {
  const history = useResidentHistory(residentId)
  const [seen, setSeen] = useState(() => readResidentSeen(residentId))
  const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant')?.id ?? null
  const last = history.at(-1)?.id ?? null
  useEffect(() => {
    if (!open || last === null || last === seen) return
    writeResidentSeen(residentId, last)
    setSeen(last)
  }, [open, last, seen, residentId])
  if (open || lastAssistant === null || seen === lastAssistant) return false
  return seen === null || history.findIndex((m) => m.id === seen) < history.findIndex((m) => m.id === lastAssistant)
}

/** What the resident needs the person for: the badge's count and the words its pill says, or null. */
function residentNeeds(resident: ResidentStatus): { count: string; summary: string } | null {
  const { attention, permissions } = resident
  if (attention === null && permissions.length === 0) return null
  const count = attention?.count ?? permissions.length
  return { count: count > 0 ? String(count) : '!', summary: attention?.summary ?? WAITING_FOR_OK }
}

/**
 * A resident in the status bar: its glyph sleeps, glows or works. Working, it grows into a pill
 * that says what it is doing; the bar grows a little with it (pure CSS on `data-state`). Needing
 * the person, a ring pulses out of it, a count replaces the unread dot and, unless it is working,
 * the pill says what is wanted. Something only the person can finish (unpublished drafts) keeps a
 * tinted count at the orb's foot that nudges now and then, and the pill says it when nothing else
 * does. A click opens or closes its chat popup; a right-click, the
 * context-menu key or Shift+F10 opens its quick actions; hovering, or focus from the keyboard,
 * shows `ResidentHoverCard`.
 */
type DropSide = 'before' | 'after'
const DRAG_TYPE = 'application/x-apiary-resident'

/** Which half of the badge the pointer is over while something is dragged onto it. */
function dropSide(e: DragEvent<HTMLElement>): DropSide {
  const r = e.currentTarget.getBoundingClientRect()
  return e.clientX < r.left + r.width / 2 ? 'before' : 'after'
}

/** What a badge needs in "Reorder residents" mode: where it is, where a drop would land, and what a drop does. */
interface BadgeReorder {
  index: number
  drop: DropSide | null
  onHover: (side: DropSide | null) => void
  onDrop: (draggedId: string, side: DropSide) => void
}

function ResidentBadge({ resident, onOpenSettings, residentCount, reorder }: {
  resident: ResidentStatus; onOpenSettings: (section: string) => void; residentCount: number; reorder: BadgeReorder | null
}): JSX.Element {
  const open = useResidentPopup().openId === resident.id
  const unread = useUnread(resident.id, open)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const needs = residentNeeds(resident)
  const pending = resident.pending
  const progress = resident.state === 'working' ? resident.progress : null
  const pill = progress !== null ? progress.label : resident.state === 'working' ? resident.activity ?? 'Working…' : needs?.summary ?? pending?.summary ?? null
  const update = residentUpdate(resident, useResidentHistory(resident.id))
  // The pill's words are the update's when it says what is wanted ("New update", "1 update for you"): a click on them shows it.
  const pillShowsUpdate = update !== null && progress === null && resident.state !== 'working' && pill !== null
  const count = progress === null ? null : <span className="resident-progress-count" data-testid="resident-progress-count">{progressCount(progress)}</span>
  const offers = openOfferCount(useProactive())
  const hasOffers = resident.kind === REGENT_KIND && offers.count > 0
  const hover = useHoverCard<HTMLButtonElement>()
  const tall = useStatusBarSize().tier === 'tall'
  return (
    <>
      <button
        ref={hover.ref}
        type="button"
        className="resident-badge"
        aria-describedby={hover.anchor === null ? undefined : `resident-hover-${resident.id}`}
        onMouseEnter={reorder === null ? hover.arm : undefined}
        onMouseLeave={hover.scheduleClose}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) hover.openNow() }}
        onBlur={hover.hideNow}
        data-testid={`resident-badge-${resident.id}`}
        data-state={resident.state}
        data-palette={resident.appearance.palette}
        data-importance={hasOffers ? offers.top ?? undefined : undefined}
        data-needs={needs !== null ? 'true' : undefined}
        data-pending={pending !== null ? 'true' : undefined}
        data-reordering={reorder !== null ? 'true' : undefined}
        data-drop={reorder?.drop ?? undefined}
        draggable={reorder !== null}
        onDragStart={reorder === null ? undefined : (e) => {
          hover.hideNow()
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(DRAG_TYPE, resident.id)
        }}
        onDragOver={reorder === null ? undefined : (e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          reorder.onHover(dropSide(e))
        }}
        onDragLeave={reorder === null ? undefined : () => { reorder.onHover(null) }}
        onDrop={reorder === null ? undefined : (e) => {
          const dragged = e.dataTransfer.getData(DRAG_TYPE)
          reorder.onHover(null)
          if (dragged === '' || dragged === resident.id) return
          e.preventDefault()
          reorder.onDrop(dragged, dropSide(e))
        }}
        aria-label={`${resident.name}: ${resident.state}${pill === null ? '' : `, ${pill}`}${progress === null ? '' : ` ${progressCount(progress)}`}${pending !== null && pill !== pending.summary ? `, ${pending.summary}` : ''}`}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => {
          hover.hideNow()
          if (reorder !== null) return
          if (pillShowsUpdate && e.target instanceof Element && e.target.closest('.resident-activity') !== null) update.show()
          else toggleResidentPopup(resident.id)
        }}
        onContextMenu={(e) => { e.preventDefault(); hover.hideNow(); setMenu({ x: e.clientX, y: e.clientY }) }}
        onKeyDown={(e) => {
          if (reorder !== null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault()
            moveResident(resident.id, reorder.index + (e.key === 'ArrowLeft' ? -1 : 1))
            return
          }
          if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
          e.preventDefault()
          const rect = e.currentTarget.getBoundingClientRect()
          setMenu({ x: rect.left, y: rect.top })
        }}
      >
        <span className="resident-badge-orb">
          <ResidentOrb state={resident.state} appearance={resident.appearance} phase={resident.phase} />
          {needs !== null && <span className="resident-count" data-testid="resident-count">{needs.count}</span>}
          {needs === null && unread && <span className="resident-unread" data-testid="resident-unread" />}
          {hasOffers && <span className="resident-offers" data-testid="resident-offers">{offers.count}</span>}
          {pending !== null && <span className="resident-pending" data-testid="resident-pending">{pending.count}</span>}
        </span>
        {tall && pill !== null ? (
          <span className="resident-lines">
            <span className="resident-name">{resident.name}</span>
            <span className="resident-activity-row"><span className="resident-activity">{pill}</span>{count}</span>
          </span>
        ) : <><span className="resident-activity">{pill ?? ''}</span>{count}</>}
        {progress !== null && (
          <span className="resident-progress-bar" data-testid="resident-progress-bar" style={{ '--resident-progress': `${String(progressPercent(progress))}%` } as CSSProperties} />
        )}
      </button>
      {hover.anchor !== null && menu === null && (
        <ResidentHoverCard resident={resident} anchor={hover.anchor} onPointerEnter={hover.keepOpen} onPointerLeave={hover.scheduleClose} />
      )}
      <ContextMenu
        items={residentMenuItems(resident, onOpenSettings, residentCount, update)}
        position={menu}
        onClose={() => { setMenu(null) }}
        testId="resident-menu"
      />
    </>
  )
}

/**
 * Every configured resident's badge, enabled or not, in the order of the `residents` setting. In
 * "Reorder residents" mode (the bar's or a badge's right-click menu) they sit in a dashed group with
 * a Done button: a badge drags onto another's left or right half, or moves with the arrow keys, and
 * each move is saved at once. Escape, a press outside the group, or Done ends the mode.
 */
export function ResidentBadges({ onOpenSettings }: { onOpenSettings: (section: string) => void }): JSX.Element {
  const residents = useResidents()
  const reordering = useResidentReorder() && residents.length > 1
  const [drop, setDrop] = useState<{ id: string; side: DropSide } | null>(null)
  const group = useRef<HTMLSpanElement>(null)
  useEscape(stopResidentReorder, { enabled: reordering })
  useOutsideDismiss(stopResidentReorder, { enabled: reordering, inside: [group] })
  const onDrop = (dragged: string, target: string, side: DropSide): void => {
    const rest = residents.map((r) => r.id).filter((id) => id !== dragged)
    moveResident(dragged, rest.indexOf(target) + (side === 'after' ? 1 : 0))
  }
  const badges = residents.map((r, index) => (
    <ResidentBadge
      key={r.id}
      resident={r}
      onOpenSettings={onOpenSettings}
      residentCount={residents.length}
      reorder={reordering ? {
        index,
        drop: drop?.id === r.id ? drop.side : null,
        onHover: (side) => { setDrop(side === null ? null : { id: r.id, side }) },
        onDrop: (dragged, side) => { onDrop(dragged, r.id, side) },
      } : null}
    />
  ))
  if (!reordering) return <>{badges}</>
  return (
    <span ref={group} className="resident-reorder" data-testid="resident-reorder" role="group" aria-label="Reorder residents: drag one onto another, or focus one and press the left or right arrow">
      {badges}
      <button type="button" className="btn small resident-reorder-done" data-testid="resident-reorder-done" onClick={stopResidentReorder}>Done</button>
    </span>
  )
}

/** The bar's own right-click item for residents: "Reorder residents", once there are two to order. */
export function useResidentBarMenuItems(): ContextMenuItem[] {
  const count = useResidents().length
  return count > 1 ? [{ id: 'reorder-residents', label: 'Reorder residents', separator: true, run: startResidentReorder }] : []
}

/** Whether any resident is configured: the status bar shows for one even with nothing else in it. */
export function useHasResidents(): boolean {
  return useResidents().length > 0
}
