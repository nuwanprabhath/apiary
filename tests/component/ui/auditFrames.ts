/**
 * The audit's `past-the-edge` rule: a control laid out in a framed box stays inside its frame. Nothing
 * clips it, so `cut-off` never sees it: in Paper's wider type Send stood across the message box's border.
 */
import { visible } from './auditDom'

/** Rounded and drawn all round: an edge a person sees. */
function framed(el: Element): boolean {
  const s = getComputedStyle(el)
  return parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0 && s.borderRightStyle !== 'none' && parseFloat(s.borderTopRightRadius) >= 3
}

const outOfFlow = (el: Element): boolean => ['absolute', 'fixed'].includes(getComputedStyle(el).position)

/** The nearest framed box `el` is laid out in; null once something on the way is placed by hand or scrolls. */
function frameOf(el: Element): Element | null {
  if (outOfFlow(el)) return null
  for (let cur = el.parentElement; cur !== null && cur !== document.body; cur = cur.parentElement) {
    if (getComputedStyle(cur).overflowX !== 'visible') return null
    if (framed(cur)) return cur
    if (outOfFlow(cur)) return null
  }
  return null
}

export function pastTheEdge(root: Element, interactive: string, add: (el: Element, detail: string) => void): void {
  for (const el of root.querySelectorAll(interactive)) {
    if (!visible(el)) continue
    const frame = frameOf(el)
    if (frame === null) continue
    const r = el.getBoundingClientRect()
    const f = frame.getBoundingClientRect()
    const border = parseFloat(getComputedStyle(frame).borderRightWidth)
    const over = Math.max(r.right - (f.right - border), f.left + border - r.left)
    if (over > 0.5) add(el, `stands ${over.toFixed(1)}px across the edge of the box round it`)
  }
}
