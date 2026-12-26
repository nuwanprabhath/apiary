/**
 * The audit's `runaway-text` rule: whatever text arrives, a popup stays a sane size. A session with
 * no name was called by its whole first prompt, so the layout picker spanned the window and the
 * Remove dialog pushed its own buttons off the screen.
 */
import { clipBox, ownPanel, ownText, POPUP, PROSE, visible } from './auditDom'

/** A block of chrome in a popup past this many lines is not a label or a sentence any more. */
const MAX_LINES = 6
/** The widest a popup that is not a modal dialog gets. */
const MAX_POPUP_WIDTH = 640
/** What a native tooltip may carry: `TOOLTIP_MAX` in `@shared/text`, and a line of its caller's words. */
const MAX_TOOLTIP = 600

const PANEL = `${POPUP}, .notification`
/** Text a person typed or asked to read in full, in a box with a height of its own. */
const FIELD = 'textarea, input, select, [contenteditable="true"]'

/** The popups themselves. */
function panels(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(PANEL)].filter((el) => {
    return visible(el) && (el.matches('.notification') || (ownPanel(el) && !laidOut(el)))
  })
}

/** A list laid out in the page (a question card's choices), which scrolls and widens with what holds it. */
function laidOut(el: Element): boolean {
  return el.matches('[role="listbox"], [role="menu"]') && getComputedStyle(el).position === 'static'
}

/** As wide as the pane it opens in (the chat's background tasks), whatever its text. */
function fillsItsPane(panel: HTMLElement): boolean {
  const pane = panel.offsetParent
  if (pane === null || getComputedStyle(panel).position !== 'absolute') return false
  const { width } = pane.getBoundingClientRect()
  return width < window.innerWidth && panel.getBoundingClientRect().width <= width + 1
}

/** In a part of the popup that scrolls on its own, below the popup's own box. */
function inOwnScroller(el: Element, panel: Element): boolean {
  for (let cur: Element | null = el; cur !== null && cur !== panel; cur = cur.parentElement) {
    const { overflowY } = getComputedStyle(cur)
    if (overflowY === 'auto' || overflowY === 'scroll') return true
  }
  return false
}

/** The box a run of words wraps in. */
function blockOf(el: Element): Element {
  let cur = el
  while (cur.parentElement !== null && getComputedStyle(cur).display.startsWith('inline')) cur = cur.parentElement
  return cur
}

/** How many lines of `block`'s own words show, once whatever clips them has. */
function linesShown(block: Element, parts: readonly Element[]): number {
  let top = Infinity
  let bottom = -Infinity
  for (const part of parts) {
    for (const node of part.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? '').trim() === '') continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const words = range.getBoundingClientRect()
      const clip = clipBox(part)
      const own = getComputedStyle(part).overflowY === 'visible' ? null : part.getBoundingClientRect()
      top = Math.min(top, Math.max(words.top, clip.top, own?.top ?? -Infinity))
      bottom = Math.max(bottom, Math.min(words.bottom, clip.bottom, own?.bottom ?? Infinity))
    }
  }
  const s = getComputedStyle(block)
  const line = Number.parseFloat(s.lineHeight) || Number.parseFloat(s.fontSize) * 1.25
  return (bottom - top) / line
}

export function runawayText(root: Element, add: (el: Element, detail: string) => void): void {
  for (const panel of panels(root)) {
    const r = panel.getBoundingClientRect()
    const over = Math.max(-r.left, -r.top, r.right - window.innerWidth, r.bottom - window.innerHeight)
    if (over > 1) add(panel, `the popup reaches ${String(Math.round(over))}px outside the window`)
    const modal = panel.getAttribute('aria-modal') === 'true'
    if (!modal && r.width > MAX_POPUP_WIDTH + 1 && !fillsItsPane(panel)) add(panel, `the popup is ${String(Math.round(r.width))}px wide (at most ${String(MAX_POPUP_WIDTH)}px): give it a max width and let its text wrap`)

    const blocks = new Map<Element, Element[]>()
    for (const el of [panel, ...panel.querySelectorAll('*')]) {
      if (ownText(el) === '' || el.closest(`${PROSE}, ${FIELD}, .visually-hidden`) !== null || !visible(el) || inOwnScroller(el, panel)) continue
      const block = blockOf(el)
      blocks.set(block, [...(blocks.get(block) ?? []), el])
    }
    for (const [block, parts] of blocks) {
      const lines = linesShown(block, parts)
      if (lines > MAX_LINES + 0.5) add(block, `runs to ${String(Math.round(lines))} lines in a popup (at most ${String(MAX_LINES)}): show a name through ui/NameText, longer text in a box that scrolls`)
    }

    // A long dialog scrolls; its answers never scroll away with it.
    for (const button of modal ? panel.querySelectorAll('.modal-actions button') : []) {
      const b = button.getBoundingClientRect()
      const c = clipBox(button)
      if (b.height > 0 && (b.bottom > c.bottom + 1 || b.top < c.top - 1)) add(button, 'a dialog\'s button is scrolled out of sight; .modal-actions holds still at the bottom')
    }
  }
  for (const el of root.querySelectorAll('[title]')) {
    const length = (el.getAttribute('title') ?? '').length
    if (length > MAX_TOOLTIP && visible(el)) add(el, `its tooltip is ${String(length)} characters long: pass the text through tooltip() from @shared/text`)
  }
}
