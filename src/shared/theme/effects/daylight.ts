import type { Effect } from './types'

/** One moment of the day: where the light is (0–1 of the window) and the colours it casts. */
interface Sky { hour: number; x: number; y: number; sun: string; sky: string; ground: string }

/** The moments a person can hold the light at, by the hour each is drawn as. */
export const DAYLIGHT_HOURS = { dawn: 6.5, day: 12.5, dusk: 18.5, night: 0 } as const

/**
 * The day in keyframes; every other time is blended from the two around it. Muted on purpose: the
 * light is seen through panels that hold white text, and `daylightColors` tells the readability
 * check every colour here.
 */
const SKIES: readonly Sky[] = [
  { hour: 0, x: 0.74, y: 0.06, sun: '#7d93bf', sky: '#26375c', ground: '#121a2c' },
  { hour: 4.5, x: 0.4, y: 0.2, sun: '#6d82b0', sky: '#2a3a60', ground: '#1a2036' },
  { hour: 6.5, x: 0.08, y: 0.5, sun: '#c08468', sky: '#5c6288', ground: '#2b2f4a' },
  { hour: 9, x: 0.24, y: 0.04, sun: '#87a3aa', sky: '#3a5f7a', ground: '#233c4c' },
  { hour: 12.5, x: 0.5, y: -0.1, sun: '#7f9fb2', sky: '#33607f', ground: '#1f4150' },
  { hour: 16, x: 0.78, y: 0.05, sun: '#a3987f', sky: '#3d5d72', ground: '#2b3a48' },
  { hour: 18.5, x: 0.94, y: 0.46, sun: '#c47a50', sky: '#76506a', ground: '#262a4a' },
  { hour: 20.5, x: 0.9, y: 0.2, sun: '#7f7fae', sky: '#363c68', ground: '#171d34' },
  { hour: 24, x: 0.74, y: 0.06, sun: '#7d93bf', sky: '#26375c', ground: '#121a2c' },
]

const channel = (c: string, i: number): number => Number.parseInt(c.slice(1 + i * 2, 3 + i * 2), 16)
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k

function mixHex(a: string, b: string, k: number): string {
  const part = (i: number): string => Math.round(lerp(channel(a, i), channel(b, i), k)).toString(16).padStart(2, '0')
  return `#${part(0)}${part(1)}${part(2)}`
}

/** The light at an hour of the day (0–24, wrapping). */
export function skyAt(hour: number): Sky {
  const h = ((hour % 24) + 24) % 24
  const next = Math.max(1, SKIES.findIndex((s) => s.hour > h))
  const a = SKIES[next - 1] as Sky
  const b = SKIES[next] as Sky
  const k = (h - a.hour) / (b.hour - a.hour)
  return {
    hour: h,
    x: lerp(a.x, b.x, k),
    y: lerp(a.y, b.y, k),
    sun: mixHex(a.sun, b.sun, k),
    sky: mixHex(a.sky, b.sky, k),
    ground: mixHex(a.ground, b.ground, k),
  }
}

/** Every colour the light can cast, whatever the hour, for the readability check. */
export function daylightColors(): string[] {
  return [...new Set(SKIES.flatMap((s) => [s.sun, s.sky, s.ground]))]
}

/**
 * One light, as through a frosted window: a source, the sky around it, and what bounces back off
 * the far side. It follows the clock, and leans a little so slowly that it is felt, not watched.
 */
export const daylight: Effect = {
  layer: 'back',
  maxOpacity: 1,
  fps: 4,
  draw(ctx, { t, w, h, hour }, { intensity, speed, density }) {
    const s = skyAt(hour)
    const lean = t * (0.02 + speed * 0.06)
    const x = (s.x + 0.05 * Math.sin(lean)) * w
    const y = (s.y + 0.04 * Math.cos(lean * 0.7)) * h
    const reach = Math.hypot(w, h)
    const pool = (px: number, py: number, r: number, stops: Array<[number, string]>): void => {
      const g = ctx.createRadialGradient(px, py, 0, px, py, r)
      for (const [at, color] of stops) g.addColorStop(at, color)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    ctx.globalAlpha = intensity * this.maxOpacity
    pool(w - x, h * 1.1, reach * 0.8, [[0, s.ground], [1, `${s.ground}00`]])
    pool(x, y, reach * (0.7 + density * 0.4), [[0, s.sky], [0.45, `${s.sky}b0`], [1, `${s.sky}00`]])
    pool(x, y, reach * (0.26 + density * 0.2), [[0, s.sun], [0.35, `${s.sun}90`], [1, `${s.sun}00`]])
    ctx.globalAlpha = 1
  },
}
