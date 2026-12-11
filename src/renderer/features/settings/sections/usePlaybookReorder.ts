import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { reorderPlaybooks } from '../../../state/playbooksStore'

const PLAYBOOK_DRAG_TYPE = 'application/x-apiary-playbook'

/** What a card spreads onto itself, and its handle onto itself, to take part in a reorder. */
export interface ReorderProps {
  card: {
    'data-dragging': boolean
    'data-drop': 'before' | 'after' | undefined
    onDragOver: (e: DragEvent<HTMLElement>) => void
    onDrop: (e: DragEvent<HTMLElement>) => void
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  }
  handle: {
    draggable: true
    onDragStart: (e: DragEvent<HTMLElement>) => void
    onDragEnd: () => void
  }
}

/** `ids` with `id` moved to `to`, counted among the others. */
function moved(ids: readonly string[], id: string, to: number): string[] {
  const rest = ids.filter((x) => x !== id)
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, id)
  return rest
}

/**
 * Settings → Playbooks' order: a card drags by its handle onto another's top or bottom half, and
 * Alt+ArrowUp or Alt+ArrowDown moves the card that has focus, as in the tab list. Each move is
 * saved at once (`reorderPlaybooks`), and the order is the one the chip and the agent see.
 */
export function usePlaybookReorder(ids: readonly string[]): (id: string) => ReorderProps {
  const [drag, setDrag] = useState<{ id: string; gap: number | null } | null>(null)
  // What had focus when Alt+arrow moved its card: it gets focus back once the list comes back moved.
  const refocus = useRef<HTMLElement | null>(null)
  const order = ids.join('\n')
  useEffect(() => {
    const el = refocus.current
    refocus.current = null
    if (el !== null && el.isConnected && document.activeElement !== el) el.focus()
  }, [order])
  const move = (id: string, to: number): void => {
    const next = moved(ids, id, to)
    if (next.some((x, i) => x !== ids[i])) reorderPlaybooks(next)
  }
  return (id) => {
    const index = ids.indexOf(id)
    const from = drag === null ? -1 : ids.indexOf(drag.id)
    // A gap next to the dragged card would leave it where it is: no marker there.
    const gap = drag?.gap ?? null
    const shown = gap === null || gap === from || gap === from + 1 ? null : gap
    return {
      card: {
        'data-dragging': drag?.id === id,
        'data-drop': shown === index ? 'before' : shown === index + 1 && index === ids.length - 1 ? 'after' : undefined,
        onDragOver: (e) => {
          if (drag === null || !e.dataTransfer.types.includes(PLAYBOOK_DRAG_TYPE)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          const r = e.currentTarget.getBoundingClientRect()
          const next = e.clientY > r.top + r.height / 2 ? index + 1 : index
          if (next !== drag.gap) setDrag({ ...drag, gap: next })
        },
        onDrop: (e) => {
          if (drag === null || drag.gap === null) return
          e.preventDefault()
          move(drag.id, drag.gap > from ? drag.gap - 1 : drag.gap)
          setDrag(null)
        },
        onKeyDown: (e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
          e.preventDefault()
          if (document.activeElement instanceof HTMLElement) refocus.current = document.activeElement
          move(id, index + (e.key === 'ArrowUp' ? -1 : 1))
        },
      },
      handle: {
        draggable: true,
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(PLAYBOOK_DRAG_TYPE, id)
          // The whole card is what is being moved, not the handle's dots.
          const card = e.currentTarget.closest('.playbook-card')
          if (card !== null) e.dataTransfer.setDragImage(card, 16, 16)
          setDrag({ id, gap: null })
        },
        onDragEnd: () => { setDrag(null) },
      },
    }
  }
}
