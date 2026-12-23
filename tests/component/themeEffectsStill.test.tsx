import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { EffectSpec } from '@shared/theme/spec'
import { ThemeEffects } from '../../src/renderer/theme/ThemeEffects'
import { must } from './must'

const LIGHT: EffectSpec[] = [{ kind: 'daylight', intensity: 1, speed: 0.5, density: 0.5 }]
const canvas = (): HTMLCanvasElement => must(document.querySelector<HTMLCanvasElement>('[data-testid="theme-effects-back"]'))
const shownWidth = (): number => Math.round(window.innerWidth * (window.devicePixelRatio || 1))
let root: Root | null = null
const show = (el: React.JSX.Element): void => {
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  flushSync(() => { root?.render(el) })
}
/** The colour where the light's sky is, as drawn. */
const colour = (): string => {
  const c = canvas()
  const [r = 0, g = 0, b = 0] = must(c.getContext('2d')).getImageData(Math.round(c.width * 0.5), Math.round(c.height * 0.1), 1, 1).data
  return [r, g, b].join()
}

describe('the light behind glass, held still', () => {
  afterEach(() => { flushSync(() => { root?.unmount() }); document.body.replaceChildren(); vi.useRealTimers() })

  it('without the GPU is a picture the size it is shown at, so nothing is stretched again on each repaint', () => {
    show(<ThemeEffects effects={LIGHT} animated={false} intensity={1} glass={{ blur: 26, saturation: 1 }} daylight="day" lowPower />)
    expect(canvas().width).toBe(shownWidth())
    expect(colour()).not.toBe('0,0,0')
  })

  it('with the GPU stays a small picture, which the compositor stretches for free', () => {
    show(<ThemeEffects effects={LIGHT} animated={false} intensity={1} glass={{ blur: 26, saturation: 1 }} daylight="day" />)
    expect(canvas().width).toBeLessThan(shownWidth() / 2)
  })

  it('still moves on with the clock', () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1, 12, 0), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    show(<ThemeEffects effects={LIGHT} animated={false} intensity={1} glass={{ blur: 26, saturation: 1 }} />)
    const noon = colour()
    vi.setSystemTime(new Date(2026, 0, 1, 23, 50))
    vi.advanceTimersByTime(5 * 60_000)
    expect(colour()).not.toBe(noon)
  })
})
