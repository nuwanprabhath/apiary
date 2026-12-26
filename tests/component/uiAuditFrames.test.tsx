import { afterEach, describe, expect, it } from 'vitest'
import { auditUi } from './ui/audit'

/** The audit's past-the-edge rule: a control across the border of the box it is laid out in. */
const flagged = (row: string, box = ''): string[] => {
  const host = document.createElement('div')
  host.innerHTML = `<div style="box-sizing: content-box; width: 100px; border: 1px solid red; border-radius: 6px; ${box}"><div style="display: flex">${row}</div></div>`
  document.body.append(host)
  return auditUi(host).filter((v) => v.rule === 'past-the-edge').map((v) => v.detail)
}
const button = (width: number, more = ''): string => `<button style="flex: none; width: ${String(width)}px; ${more}">Send</button>`

afterEach(() => { document.body.replaceChildren() })

describe('UI audit: controls past the edge of their box', () => {
  it('flags one that stands across the border, however little', () => {
    expect(flagged(button(60) + button(45))).toEqual(['stands 5.0px across the edge of the box round it'])
  })

  it('leaves alone one that ends at the border, one placed by hand, and a row that scrolls', () => {
    expect(flagged(button(60) + button(40))).toEqual([])
    expect(flagged(button(20, 'position: absolute; left: 95px'), 'position: relative;')).toEqual([])
    expect(flagged(button(60) + button(60), 'overflow-x: auto;')).toEqual([])
  })
})
