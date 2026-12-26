import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import '../../src/renderer/styles.css'
import { auditUi } from './ui/audit'

/** The audit's runaway-text rule, on the two popups a session named by its whole first prompt broke, and on what it leaves alone. */
const MESSAGE = 'This work was started with Antigravity. Here is where it stands. Compare the two models and say which to use. '.repeat(25)
const SURFACE = 'background: rgb(20, 22, 30); color: rgb(230, 230, 230); font-size: 13px; line-height: 20px;'

function flagged(html: string): string[] {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  return auditUi(host).filter((v) => v.rule === 'runaway-text').map((v) => v.detail)
}

afterEach(() => { document.body.replaceChildren() })

describe('UI audit: runaway text', () => {
  it('flags the layout picker whose heading was a whole message', () => {
    const found = flagged(`<div role="dialog" style="position: fixed; top: 40px; left: 8px; right: 8px; ${SURFACE}"><div>Move “${MESSAGE}” here</div></div>`)
    expect(found.some((d) => d.includes('px wide'))).toBe(window.innerWidth > 660)
    expect(found.some((d) => d.includes('lines in a popup'))).toBe(true)
  })

  it('flags the Remove dialog whose title filled the screen and pushed its buttons off the bottom', () => {
    const found = flagged(
      `<div style="position: fixed; inset: 0; display: grid; place-items: center;"><div role="dialog" aria-modal="true" style="width: 440px; ${SURFACE}">
        <h2>Remove this session?</h2><p><strong>${MESSAGE}</strong> will no longer appear in Apiary.</p>
        <div class="modal-actions"><button class="btn">Cancel</button></div></div></div>`)
    expect(found.some((d) => d.includes('outside the window'))).toBe(true)
    expect(found.some((d) => d.includes('lines in a popup'))).toBe(true)
  })

  it('flags a dialog that scrolls its buttons away with its text', () => {
    const found = flagged(
      `<div role="dialog" aria-modal="true" style="position: fixed; top: 0; left: 0; width: 400px; height: 200px; overflow: auto; ${SURFACE}">
        <div style="height: 600px"></div><div class="modal-actions" style="position: static"><button class="btn">Remove</button></div></div>`)
    expect(found).toEqual([expect.stringContaining('scrolled out of sight')])
  })

  it('flags an error notification that is a page of text, and a tooltip that is one', () => {
    expect(flagged(`<div class="notification" style="animation: none; width: 400px; ${SURFACE}"><p>${MESSAGE}</p></div>`)).toContainEqual(expect.stringContaining('lines in a popup'))
    document.body.replaceChildren()
    expect(flagged(`<button class="btn" title="${MESSAGE}">Tab</button>`)).toEqual([expect.stringContaining('tooltip is')])
  })

  it('leaves alone a clamped name, a scrolling box, prose, a text field and an ordinary sentence', () => {
    const popup = (inner: string): string => `<div role="dialog" style="position: fixed; top: 8px; left: 8px; width: 400px; ${SURFACE}">${inner}</div>`
    expect(flagged(popup(`<strong style="display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${MESSAGE}</strong>`))).toEqual([])
    expect(flagged(popup(`<pre style="max-height: 180px; overflow: auto; white-space: pre-wrap;">${MESSAGE}</pre>`))).toEqual([])
    expect(flagged(popup(`<div class="markdown" style="max-height: 300px; overflow: hidden;"><p>${MESSAGE}</p></div>`))).toEqual([])
    expect(flagged(popup(`<textarea style="width: 300px; height: 300px;">${MESSAGE}</textarea>`))).toEqual([])
    expect(flagged(popup('<p>The conversation itself is not deleted. It stays on disk, and this session can be brought back later from File > Import.</p>'))).toEqual([])
  })

  it('leaves alone a list laid out in the page, and a panel as wide as the pane it opens in', async () => {
    await page.viewport(1200, 600)
    expect(flagged(`<main style="position: absolute; left: 0; width: 1000px; ${SURFACE}"><div role="listbox" style="height: 900px;">One</div></main>`)).toEqual([])
    document.body.replaceChildren()
    expect(flagged(`<main style="position: absolute; left: 0; width: 1000px; height: 300px;"><div role="dialog" style="position: absolute; left: 0; right: 0; ${SURFACE}">Tasks</div></main>`)).toEqual([])
    document.body.replaceChildren()
    expect(flagged(`<div role="dialog" style="position: fixed; left: 0; width: 1000px; ${SURFACE}">Move here</div>`)).toEqual([expect.stringContaining('px wide')])
  })

  it('leaves alone long text on the page itself', () => {
    expect(flagged(`<main style="width: 400px; ${SURFACE}"><p>${MESSAGE}</p></main>`)).toEqual([])
  })
})
