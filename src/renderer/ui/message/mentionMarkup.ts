import { findMentions, WHOLE_FILE_NAME, type MentionContext } from '@shared/mentions/kinds'

const MENTION_ATTR = 'data-file-mention'
const REF_ATTR = 'data-ref-link'
const REF_COPY_ATTR = 'data-ref-copy'

/** The copy button beside a reference link an element is in, and the reference as written, if it is one. */
export function refCopyOf(el: Element | null): { button: HTMLElement; text: string } | null {
  const button = el?.closest<HTMLElement>(`button[${REF_COPY_ATTR}]`) ?? null
  const text = button?.getAttribute(REF_COPY_ATTR) ?? null
  return button === null || text === null ? null : { button, text }
}

/** The text of the file mention an element carries, if it is one. */
export function mentionOf(el: Element | null): string | null {
  return el?.closest(`[${MENTION_ATTR}]`)?.getAttribute(MENTION_ATTR) ?? null
}

/** The URL of the reference link an element is in, if it is one. */
export function refLinkOf(el: Element | null): string | null {
  return el?.closest(`a[${REF_ATTR}]`)?.getAttribute('href') ?? null
}

function markFile(el: HTMLElement, text: string): void {
  el.setAttribute(MENTION_ATTR, text)
  el.setAttribute('role', 'link')
  el.tabIndex = 0
  el.classList.add('file-mention')
}

/**
 * The link and a copy button for its text, together: the button shows while either is hovered or
 * focused, floating above the link (CSS), so the text never moves when it shows. It has no text of
 * its own, so a selection of the message copies none of it.
 */
function withCopyButton(a: HTMLAnchorElement, text: string): HTMLElement {
  const wrap = document.createElement('span')
  wrap.classList.add('ref-link-wrap')
  const button = document.createElement('button')
  button.type = 'button'
  button.classList.add('ref-copy')
  button.setAttribute('data-testid', 'ref-copy')
  // A layer of its own over the line above, text or time, as the card is.
  button.setAttribute('data-popup', '')
  button.setAttribute(REF_COPY_ATTR, text)
  button.setAttribute('aria-label', `Copy ${text}`)
  button.title = `Copy ${text}`
  a.replaceWith(wrap)
  wrap.append(a, button)
  return wrap
}

/** Link text that is a reference as written: `!34`, `#12`, `group/project!34`. */
const REFERENCE_TEXT = /^(?:[\w.-]+(?:\/[\w.-]+)+)?[!#]\d+$/

/** True for an element that clips what is drawn outside it (a scrolling transcript, a popup's body). */
function clips(el: Element): boolean {
  const s = getComputedStyle(el)
  return s.overflowY !== 'visible' || s.overflowX !== 'visible'
}

/**
 * Before a reference's copy button shows: above the link, or below it (`data-below`) when above
 * would be cut off by the box that clips it or by the window (a reference on a scroller's first line).
 */
export function placeRefCopy(target: EventTarget | null): void {
  const wrap = target instanceof Element ? target.closest<HTMLElement>('.ref-link-wrap') : null
  const button = wrap?.querySelector<HTMLElement>('.ref-copy') ?? null
  if (wrap === null || button === null) return
  let clipTop = 0
  for (let el = wrap.parentElement; el !== null; el = el.parentElement) {
    if (clips(el)) { clipTop = Math.max(clipTop, el.getBoundingClientRect().top); break }
  }
  const above = wrap.getBoundingClientRect().top - button.offsetHeight
  wrap.toggleAttribute('data-below', above < clipTop)
}

function markProse(node: Text, context: MentionContext): void {
  const text = node.data
  const mentions = findMentions(text, context)
  if (mentions.length === 0) return
  const parts = document.createDocumentFragment()
  let from = 0
  for (const m of mentions) {
    parts.append(text.slice(from, m.index))
    if (m.target.kind === 'file') {
      const span = document.createElement('span')
      span.textContent = m.text
      markFile(span, m.target.text)
      parts.append(span)
    } else {
      const a = document.createElement('a')
      a.textContent = m.text
      a.href = m.target.href
      a.setAttribute(REF_ATTR, m.kind)
      a.classList.add('ref-link')
      parts.append(withCopyButton(a, m.text))
    }
    from = m.index + m.text.length
  }
  parts.append(text.slice(from))
  node.replaceWith(parts)
}

/**
 * A copy button on every reference Claude wrote as a markdown link (`[!1744](…/merge_requests/1744)`),
 * the same as on one Apiary linked in running text. It needs no project: the link already says
 * where it goes, so every rendered message gets it, wherever it is shown.
 */
export function withReferenceCopyButtons(html: string): string {
  if (!html.includes('<a')) return html
  const root = document.createElement('div')
  root.innerHTML = html
  let changed = false
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const text = a.textContent.trim()
    if (REFERENCE_TEXT.test(text) && a.closest('pre, .ref-link-wrap') === null) { withCopyButton(a, text); changed = true }
  }
  return changed ? root.innerHTML : html
}

/**
 * Marks the mentions in already-sanitised markdown HTML: file names (inline code and links that
 * are only a file name, and file names in running text) and references such as `#12` and `!34`
 * in running text. Code blocks, inline code and real links are left alone. Only text is wrapped,
 * and every href comes from a resolver that builds it on the repository's web URL, so nothing it
 * is given can become markup.
 */
export function markMentions(html: string, context: MentionContext): string {
  const root = document.createElement('div')
  root.innerHTML = html
  const texts: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) texts.push(n as Text)
  for (const node of texts) {
    const parent = node.parentElement
    if (parent === null || parent.closest('pre, a[href]') !== null) continue
    const whole = parent.matches('code, a') && parent.childNodes.length === 1
    if (whole) {
      if (context.files && WHOLE_FILE_NAME.test(node.data.trim())) markFile(parent, node.data.trim())
    } else if (parent.closest('code') === null) markProse(node, context)
  }
  return root.innerHTML
}
