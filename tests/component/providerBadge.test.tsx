import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { PROVIDER_IDS } from '@shared/domain/ids'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import { ProviderBadge } from '../../src/renderer/ui/ProviderBadge'
import { mountUi } from './mountUi'

const badges = <>{PROVIDER_IDS.map((id) => <ProviderBadge key={id} provider={id} />)}</>
const badge = (label: string): Element => page.getByRole('img', { name: label }).element()

describe('ProviderBadge', () => {
  it('is named by its provider and carries its letters', async () => {
    await mountUi(badges)
    for (const id of PROVIDER_IDS) expect(badge(PROVIDER_TEXT[id].label).textContent).toBe(PROVIDER_TEXT[id].badge)
  })

  it('each provider differs with colour removed', async () => {
    await mountUi(badges)
    const outlines = PROVIDER_IDS.map((id) => badge(PROVIDER_TEXT[id].label).querySelector('[data-outline]')?.getAttribute('data-outline'))
    expect(outlines).toEqual(['square', 'circle', 'hexagon'])
    const shapes = PROVIDER_IDS.map((id) => badge(PROVIDER_TEXT[id].label).querySelector('[data-outline]')?.outerHTML)
    expect(new Set(shapes).size).toBe(3)
    expect(new Set(PROVIDER_IDS.map((id) => badge(PROVIDER_TEXT[id].label).textContent)).size).toBe(3)
  })

  it('draws in the text colour, whatever it stands in, at one fixed size', async () => {
    await mountUi(<div style={{ color: 'rgb(1, 2, 3)', display: 'flex', width: 10 }}>{badges}</div>)
    for (const id of PROVIDER_IDS) {
      const el = badge(PROVIDER_TEXT[id].label)
      const outline = el.querySelector('[data-outline]')!
      const letters = el.querySelector('text')!
      expect(getComputedStyle(outline).stroke).toBe('rgb(1, 2, 3)')
      expect(getComputedStyle(letters).fill).toBe('rgb(1, 2, 3)')
      // A shrinking row never takes width from it.
      expect(el.getBoundingClientRect().width).toBe(18)
      expect(el.getBoundingClientRect().height).toBe(18)
    }
  })
})
