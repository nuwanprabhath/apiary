import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { PROVIDER_IDS } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { ProviderBadge } from '../../src/renderer/ui/ProviderBadge'
import { mountUi } from './mountUi'

const badges = <>{PROVIDER_IDS.map((id) => <ProviderBadge key={id} provider={id} />)}</>
const badge = (label: string): Element => page.getByRole('img', { name: label }).element()

describe('ProviderBadge', () => {
  it('is named by its provider and carries its letters', async () => {
    await mountUi(badges)
    for (const id of PROVIDER_IDS) expect(badge(PROVIDERS[id].text.label).textContent).toBe(PROVIDERS[id].badge.letters)
  })

  it('each provider differs with colour removed', async () => {
    await mountUi(badges)
    const outlines = PROVIDER_IDS.map((id) => badge(PROVIDERS[id].text.label).querySelector('[data-outline]')?.getAttribute('data-outline'))
    expect(outlines).toEqual(['square', 'circle', 'hexagon', 'shield'])
    const shapes = PROVIDER_IDS.map((id) => badge(PROVIDERS[id].text.label).querySelector('[data-outline]')?.outerHTML)
    expect(new Set(shapes).size).toBe(PROVIDER_IDS.length)
    expect(new Set(PROVIDER_IDS.map((id) => badge(PROVIDERS[id].text.label).textContent)).size).toBe(PROVIDER_IDS.length)
  })

  it('draws in the text colour, whatever it stands in, at one fixed size', async () => {
    await mountUi(<div style={{ color: 'rgb(1, 2, 3)', display: 'flex', width: 10 }}>{badges}</div>)
    for (const id of PROVIDER_IDS) {
      const el = badge(PROVIDERS[id].text.label)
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
