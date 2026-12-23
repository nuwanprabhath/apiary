import { describe, it, expect } from 'vitest'
import { read, walk } from './allowlist'

/**
 * Prevents: an animation that changes a CSS custom property. Chromium restyles everything that
 * reads the property on every frame, on the main thread, for as long as it runs. The orbit working
 * animations did (60 restyles and 66 ms of work a second), and so did a folded pane's border glow.
 */
const setsCustomProperty = (css: string): string[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)]
    .filter(([, , steps]) => /[{;]\s*--[\w-]+\s*:/.test(steps ?? ''))
    .map(([, name]) => name ?? '')

describe('animations move without restyling the page', () => {
  it('sees a custom property in any step, and not one that is only read', () => {
    expect(setsCustomProperty('@keyframes border-glow { to { --glow-angle: 360deg; } }')).toEqual(['border-glow'])
    expect(setsCustomProperty('@keyframes a { from { opacity: 0; } 50% { opacity: 1; --x: 1; } }')).toEqual(['a'])
    expect(setsCustomProperty('@keyframes b { to { translate: var(--x); } }')).toEqual([])
  })

  it('no @keyframes sets a custom property', () => {
    const found = walk(['src/renderer/styles'], ['.css']).flatMap((f) => setsCustomProperty(read(f)).map((name) => `${f}: ${name}`))
    const fix = 'Animate `translate`, `rotate`, `scale` or `opacity` on an element instead (they run on the compositor); ' +
      '`BorderGlow` turns a beam behind a still mask, and the orbit engine in 35-busy.css builds a circle from two waves.'
    expect(found.length === 0 ? [] : [fix, ...found]).toEqual([])
  })
})
