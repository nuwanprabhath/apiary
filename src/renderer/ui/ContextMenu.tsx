import { type CSSProperties, type JSX, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEscape } from './useEscape'
import { useOutsideDismiss } from './useOutsideDismiss'
import { closeOpenHoverCard } from './useHoverCard'
import { itemsIn, Menu } from './Menu'
import { CheckIcon, SubmenuArrowIcon } from './icons'
import { InfoIcon } from './icons/InfoIcon'
import { InfoCard } from './InfoCard'
import type { ContextMenuItem } from './contextMenuItem'
import { NameText } from './NameText'
import { tooltip } from '@shared/text'

/** `above`: the menu ends at `y`, for one opened from a button at the window's bottom. */
export interface MenuPosition { x: number; y: number; above?: boolean }

interface Props {
  items: ContextMenuItem[]
  /** Where the right-click happened, in viewport coordinates. Null closes the menu. */
  position: MenuPosition | null
  onClose: () => void
  testId?: string
  /** Whether the menu takes focus when it opens. Off for a menu opened beside a text field the user
   *  is still typing in, which has to keep its caret. */
  focusOnOpen?: boolean
}

/**
 * The one right-click menu, shared by the tab strip, the terminal, the sidebar and the text menus.
 *
 * Fixed to the viewport so it is never clipped by the scrolling or overflow of its opener (the tab
 * strip and the sidebar both scroll).
 *
 * Portalled to the body: fixed positioning escapes overflow but not a stacking context, and glass
 * isolates each panel into one (`isolation: isolate`), so inside the sidebar the pane beside it
 * painted over the part of the menu that reached across.
 */
export function ContextMenu({ items, position, onClose, testId, focusOnOpen = true }: Props): JSX.Element | null {
  const rootRef = useRef<HTMLElement | null>(null)

  /**
   * Nudged back on screen when opened near an edge. Measured after rendering at the requested
   * point, since the menu has no size until it is in the document; the layout effect runs before paint.
   * Measured again whenever the menu's size changes while open (its items change, or a theme with
   * taller rows applies), or a menu opened from the status bar grows past the window's bottom.
   */
  const [nudge, setNudge] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (position === null || root === null) {
      setNudge(null)
      return
    }
    const place = (): void => {
      const rect = root.getBoundingClientRect()
      const left = position.x + rect.width > window.innerWidth
        ? Math.max(0, window.innerWidth - rect.width - 4)
        : position.x
      const top = position.above === true
        ? Math.max(0, position.y - rect.height)
        : position.y + rect.height > window.innerHeight
          ? Math.max(0, window.innerHeight - rect.height - 4)
          : position.y
      setNudge((cur) => {
        const next = left === position.x && top === position.y ? null : { top, left }
        return cur?.top === next?.top && cur?.left === next?.left ? cur : next
      })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(root)
    return () => { observer.disconnect() }
  }, [position])

  // Escape goes through the shared stack, so a context menu opened from inside another popup
  // doesn't also close that popup. A press anywhere outside is handled here directly.
  const open = position !== null
  // A hover card left open by the row whose button opened this menu would draw over it.
  useLayoutEffect(() => { if (open) closeOpenHoverCard() }, [open])
  useEscape(onClose, { enabled: position !== null })
  useOutsideDismiss(onClose, { enabled: position !== null, inside: [rootRef] })

  if (position === null) return null

  return createPortal(
    <ContextMenuPanel
      items={items}
      onClose={onClose}
      testId={testId ?? 'context-menu'}
      focusOnOpen={focusOnOpen}
      rootRef={rootRef}
      style={{ top: nudge?.top ?? position.y, left: nudge?.left ?? position.x }}
    />,
    document.body,
  )
}

interface PanelProps {
  items: ContextMenuItem[]
  onClose: () => void
  testId: string
  focusOnOpen: boolean
  rootRef: RefObject<HTMLElement | null>
  style: CSSProperties
}

/** Holds which submenu is open, so it starts closed each time the menu opens. */
function ContextMenuPanel({ items, onClose, testId, focusOnOpen, rootRef, style }: PanelProps): JSX.Element {
  const [openId, setOpenId] = useState<string | null>(null)
  const [card, setCard] = useState<{ id: string; anchor: DOMRect } | null>(null)
  const onInfo = (id: string, anchor: DOMRect | null, replace = false): void => {
    setCard((cur) => (anchor !== null ? { id, anchor } : replace || cur?.id === id ? null : cur))
  }
  const text = card === null ? undefined : items.find((i) => i.id === card.id)?.info
  return (
    <Menu className="context-menu-floating" testId={testId} ref={rootRef} focusOnOpen={focusOnOpen} style={style}>
      {items.map((item) => (
        <ContextMenuEntry key={item.id} item={item} open={openId === item.id} onOpen={setOpenId} onClose={onClose} onInfo={onInfo} />
      ))}
      {card !== null && text !== undefined && text !== '' && <InfoCard anchor={card.anchor} text={text} testId="menu-info-card" />}
    </Menu>
  )
}

function itemText(item: ContextMenuItem): JSX.Element {
  const label = item.tag === undefined
    ? <NameText {...(item.detail === undefined ? {} : { className: 'context-menu-label' })} text={item.label} />
    : <span className="context-menu-tagged"><NameText text={item.label} /><span className="provider-preview">{item.tag}</span></span>
  if (item.detail === undefined) return label
  return (
    <>
      {label}
      <span className="context-menu-detail" title={tooltip(item.detail)}>{item.detail}</span>
    </>
  )
}

interface EntryProps {
  item: ContextMenuItem
  open: boolean
  onOpen: (id: string | null) => void
  onClose: () => void
  /** Hover or focus on the item (its rect) or off it (null): the panel shows one info card for the latest. */
  onInfo: (id: string, anchor: DOMRect | null, replace?: boolean) => void
}

function ContextMenuEntry({ item, open, onOpen, onClose, onInfo }: EntryProps): JSX.Element {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const flyoutRef = useRef<HTMLElement | null>(null)
  const [flipped, setFlipped] = useState(false)
  const info = item.info !== undefined && item.info !== '' ? item.info : null
  const submenu = item.submenu !== undefined && item.submenu.length > 0 ? item.submenu : null

  // A flyout that would run off the right edge opens to the left of its parent. Measured in its
  // unflipped place each time it opens: closing resets the flip, so a reopen starts from there.
  useLayoutEffect(() => {
    if (!open) {
      setFlipped(false)
      return
    }
    const right = flyoutRef.current?.getBoundingClientRect().right
    if (right !== undefined && right > window.innerWidth) setFlipped(true)
  }, [open])

  // Opening a submenu moves focus into it, once it is in the document. If that focus is lost when
  // the flyout goes (a hover elsewhere took it), the parent item takes it back.
  useEffect(() => {
    const button = buttonRef.current
    if (!open || flyoutRef.current === null) return
    itemsIn(flyoutRef.current)[0]?.focus()
    return () => {
      if (document.activeElement === document.body) button?.focus()
    }
  }, [open])

  const button = (
    <button
      ref={buttonRef}
      className={submenu === null ? 'context-menu-item' : 'context-menu-item context-menu-parent'}
      data-testid={`context-menu-${item.id}`}
      data-separator={item.separator === true}
      data-info={info !== null}
      aria-description={info ?? undefined}
      role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={item.checked}
      aria-haspopup={submenu === null ? undefined : 'menu'}
      aria-expanded={submenu === null ? undefined : open}
      disabled={item.disabled ?? false}
      title={item.disabled === true && item.disabledReason !== undefined ? tooltip(item.disabledReason) : undefined}
      onClick={() => {
        if (submenu !== null) { onOpen(item.id); return }
        item.run?.()
        onClose()
      }}
      onMouseEnter={(e) => {
        onOpen(submenu === null ? null : item.id)
        onInfo(item.id, info === null ? null : e.currentTarget.getBoundingClientRect(), true)
      }}
      onMouseLeave={() => { onInfo(item.id, null) }}
      onFocus={(e) => { onInfo(item.id, info === null ? null : e.currentTarget.getBoundingClientRect()) }}
      onBlur={() => { onInfo(item.id, null) }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' && submenu !== null) { e.preventDefault(); onOpen(item.id) }
      }}
    >
      {item.checked !== undefined && <CheckIcon className="context-menu-check" on={item.checked} />}
      {info === null ? itemText(item) : <span className="context-menu-text">{itemText(item)}</span>}
      {info !== null && <InfoIcon className="info-icon" />}
      {submenu !== null && <SubmenuArrowIcon className="context-menu-arrow" />}
    </button>
  )

  if (submenu === null) return button

  return (
    <div className="context-menu-sub">
      {button}
      {open && (
        <Menu
          className={flipped ? 'context-menu context-menu-flyout context-menu-flyout-left' : 'context-menu context-menu-flyout'}
          testId="context-submenu"
          ref={flyoutRef}
          focusOnOpen={false}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft') return
            e.preventDefault()
            onOpen(null)
            buttonRef.current?.focus()
          }}
        >
          {submenu.map((sub) => (
            <button
              key={sub.id}
              className="context-menu-item"
              data-testid={`context-menu-${sub.id}`}
              data-separator={sub.separator === true}
              role={sub.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={sub.checked}
              disabled={sub.disabled ?? false}
              title={tooltip((sub.disabled === true ? sub.disabledReason : undefined) ?? sub.label)}
              onClick={() => { sub.run?.(); onClose() }}
            >
              {sub.checked !== undefined && <CheckIcon className="context-menu-check" on={sub.checked} />}
              {sub.tag === undefined && sub.detail === undefined ? sub.label : itemText(sub)}
            </button>
          ))}
        </Menu>
      )}
    </div>
  )
}
