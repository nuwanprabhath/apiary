/** What the UI audit's rules (./audit.ts, ./auditRunaway.ts) read off the page. */

export const POPUP = '[role="menu"], [role="listbox"], [role="dialog"], [role="tooltip"], [role="alertdialog"], [data-popup]'
/** Content, not chrome: prose the user or Claude wrote, where lists and long lines are content. */
export const PROSE = '.markdown, [data-prose]'

/** Drawn over the page rather than laid out in it: something of its own (or a wrapper it sits in) is
 *  taken out of the flow. A listbox that is a panel of its own, the shell's terminal list, has
 *  nothing behind it to show through. */
function floats(el: Element): boolean {
  if (el.matches('[data-popup], :modal, :popover-open')) return true
  for (let cur: Element | null = el; cur !== null && cur !== document.body; cur = cur.parentElement) {
    const position = getComputedStyle(cur).position
    if (position === 'absolute' || position === 'fixed') return true
  }
  return false
}

/** A popup in its own right: not a listbox or a menu laid out inside one, whose surface that popup draws. */
export function ownPanel(el: Element): boolean {
  const position = getComputedStyle(el).position
  return position === 'absolute' || position === 'fixed' || (floats(el) && (el.parentElement?.closest(POPUP) ?? null) === null)
}

export function describe(el: Element): string {
  const parts: string[] = []
  let cur: Element | null = el
  for (let i = 0; cur !== null && cur !== document.body && i < 3; i++, cur = cur.parentElement) {
    const id = cur.getAttribute('data-testid')
    const role = cur.getAttribute('role')
    const cls = [...cur.classList].slice(0, 2).join('.')
    parts.unshift(id !== null ? `[${id}]` : `${cur.tagName.toLowerCase()}${role !== null ? `[role=${role}]` : ''}${cls !== '' ? `.${cls}` : ''}`)
    if (id !== null) break
  }
  const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
  return `${parts.join(' > ')}${text !== '' ? ` "${text}"` : ''}`
}

export function visible(el: Element): boolean {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return false
  if (el.closest('[aria-hidden="true"], [inert], [hidden]') !== null) return false
  const r = el.getBoundingClientRect()
  if (r.width < 1 || r.height < 1) return false
  for (let cur: Element | null = el; cur !== null; cur = cur.parentElement) {
    const s = getComputedStyle(cur)
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || parseFloat(s.opacity) === 0) return false
  }
  // Clipped wholly out of view by an ancestor (a hint dropped to a hidden second line) is not seen.
  const c = clipBox(el)
  return r.right > c.left && r.left < c.right && r.bottom > c.top && r.top < c.bottom
}

/** The nearest ancestor that clips its content, and the box it clips to. */
export function clipBox(el: Element): DOMRect {
  let box = new DOMRect(0, 0, window.innerWidth, window.innerHeight)
  for (let cur = el.parentElement; cur !== null; cur = cur.parentElement) {
    const s = getComputedStyle(cur)
    const fixed = s.position === 'fixed'
    const clipsX = s.overflowX !== 'visible'
    const clipsY = s.overflowY !== 'visible'
    if (!clipsX && !clipsY) {
      if (fixed) break
      continue
    }
    const r = cur.getBoundingClientRect()
    const left = clipsX ? Math.max(box.left, r.left) : box.left
    const right = clipsX ? Math.min(box.right, r.right) : box.right
    const top = clipsY ? Math.max(box.top, r.top) : box.top
    const bottom = clipsY ? Math.min(box.bottom, r.bottom) : box.bottom
    box = new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
    if (fixed) break
  }
  return box
}

export function ownText(el: Element): string {
  let t = ''
  for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) t += n.textContent ?? ''
  return t.trim()
}
