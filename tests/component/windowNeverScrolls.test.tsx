import { describe, it, expect } from 'vitest'
import { renderApp } from './renderApp'
import { stays, until } from './helpers'
import { scoutStatus, withScout } from './residentFixtures'

/** On Linux a page that is even 1px taller than the window gets a scrollbar, which narrows every
 *  pane: a resident's pulse ring, scaled out below the status bar, did that on every pulse. */
const pageFits = (): boolean => {
  const de = document.documentElement
  return de.scrollHeight <= de.clientHeight && de.scrollWidth <= de.clientWidth
}

describe('the window', () => {
  it('never scrolls while a resident pulses for your attention', async () => {
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => document.querySelector('[data-testid="resident-badge-scout"]') !== null)
    fake.emit('residentsChanged', [scoutStatus('idle', { pending: { count: 2, summary: '2 updates for you', items: ['#12 (2)'] } })])
    await until(() => document.querySelector('[data-testid="resident-badge-scout"][data-pending]') !== null)
    // A whole pulse (3.2 s): the ring is largest at its end.
    await stays(pageFits, 3_500, 'the page no taller or wider than the window')
  })

  it('never scrolls for something drawn past its edge, nor when asked to', async () => {
    await renderApp()
    const shell = document.querySelector<HTMLElement>('.app-shell')!
    const out = document.createElement('div')
    out.style.cssText = 'position:absolute;left:0;bottom:-40px;width:10px;height:10px;right:-40px'
    shell.append(out)
    expect(pageFits()).toBe(true)
    out.scrollIntoView()
    expect(document.documentElement.scrollTop + shell.scrollTop).toBe(0)
    out.remove()
  })
})
