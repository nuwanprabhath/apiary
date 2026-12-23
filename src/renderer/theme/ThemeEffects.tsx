import { type JSX, useEffect, useRef } from 'react'
import type { EffectSpec } from '@shared/theme/spec'
import { EFFECTS } from '@shared/theme/effects'
import { parseColor, saturate, toHex8 } from '@shared/theme/color'
import { DAYLIGHT_HOURS } from '@shared/theme/effects/daylight'
import type { DaylightMode } from '@shared/theme/state'
import { THEME_CHANGE_EVENT } from './applyTheme'

const FPS = 30
const MAX_DPR = 1.5
/** Below this rate the next frame is waited for on a timer, so the window is not woken 60 times a second for nothing. */
const TIMER_FPS = 12
/**
 * Without GPU compositing (Chromium's own choice on some Linux drivers, VMs and remote desktops)
 * every animation frame is composited on the CPU, and an animated theme measurably slowed
 * hovering, dragging and typing (tests/e2e/bench/themePerf.spec.ts with APIARY_BENCH_GPU=off).
 * There the effects move at half the rate and draw at 1× resolution.
 */
const LOW_POWER_FPS = 15
const LOW_POWER_DPR = 1
/** How often a still frame that follows the clock is drawn again. */
const STILL_REFRESH_MS = 5 * 60_000
/** A window left in the background this long stops animating until it is focused again. */
const BLUR_PAUSE_MS = 30_000

/**
 * Stretches a small canvas's picture to the size it is shown at, once. Shown small, the browser
 * stretches it again for every repaint above it, which without GPU compositing costs more than
 * everything else on the page (tests/e2e/bench/themePerf.spec.ts with APIARY_BENCH_GPU=off).
 */
function stretch(canvas: HTMLCanvasElement): void {
  const small = new OffscreenCanvas(canvas.width, canvas.height)
  small.getContext('2d')?.drawImage(canvas, 0, 0)
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(window.innerWidth * dpr)
  canvas.height = Math.round(window.innerHeight * dpr)
  const ctx = canvas.getContext('2d')
  if (ctx === null) return
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(small, 0, 0, canvas.width, canvas.height)
}

function hourOf(mode: DaylightMode): number {
  if (mode !== 'follow') return DAYLIGHT_HOURS[mode]
  const now = new Date()
  return now.getHours() + now.getMinutes() / 60
}

interface Props {
  effects: EffectSpec[]
  /** Off (or reduced motion in effect, `state/motion.ts`) draws a still frame. */
  animated: boolean
  /** 0–1. */
  intensity: number
  /**
   * A glass theme's blur and saturation. Done here, not with `backdrop-filter` on the panels: a
   * live backdrop filter per pane re-ran every frame and, without GPU compositing, made hovering
   * lag by most of a second (tests/e2e/bench/themePerf.spec.ts). The back canvas is drawn at a
   * fraction of the window's resolution and scaled up, which is the blur.
   */
  glass?: { blur: number; saturation: number } | null
  /** The moment the daylight effect shows. */
  daylight?: DaylightMode
  /** True when Chromium composites in software (see LOW_POWER_FPS). */
  lowPower?: boolean
}

/**
 * One canvas behind the panels and one over them; the drawing is `shared/theme/effects`, this
 * decides *when*: at most 30 fps, never while the window is hidden, not after 30 s in the
 * background, one still frame when motion is off, and nothing at all with no effects.
 */
export function ThemeEffects({ effects, animated, intensity, glass = null, daylight = 'follow', lowPower = false }: Props): JSX.Element | null {
  const back = useRef<HTMLCanvasElement | null>(null)
  const front = useRef<HTMLCanvasElement | null>(null)
  const canvasEffects = effects.filter((e) => e.kind !== 'neon-glow')
  const hasBack = canvasEffects.some((e) => EFFECTS[e.kind as keyof typeof EFFECTS].layer === 'back')
  const hasFront = canvasEffects.some((e) => EFFECTS[e.kind as keyof typeof EFFECTS].layer === 'front')
  const signature = JSON.stringify(canvasEffects)

  useEffect(() => {
    if (canvasEffects.length === 0) return
    let colors = new Map<string, string>()
    const readColors = (): void => {
      const css = getComputedStyle(document.documentElement)
      colors = new Map(canvasEffects.map((e) => {
        const token = e.color ?? 'accent'
        const value = css.getPropertyValue(`--${token}`).trim() || '#ffffff'
        const parsed = glass === null ? null : parseColor(value)
        return [token, parsed === null || glass === null ? value : toHex8(saturate(parsed, glass.saturation))]
      }))
    }
    readColors()

    const size = (): void => {
      const dpr = Math.min(window.devicePixelRatio || 1, lowPower ? LOW_POWER_DPR : MAX_DPR)
      // Behind glass: about one canvas pixel per third of the blur radius; the browser's smoothing does the blurring.
      const backScale = glass === null ? dpr : Math.min(dpr, 3 / Math.max(3, glass.blur))
      for (const [c, scale] of [[back.current, backScale], [front.current, dpr]] as const) {
        if (c === null) continue
        c.width = Math.max(1, Math.round(window.innerWidth * scale))
        c.height = Math.max(1, Math.round(window.innerHeight * scale))
        c.getContext('2d')?.setTransform(scale, 0, 0, scale, 0, 0)
      }
    }

    const wanted = Math.max(...canvasEffects.map((e) => EFFECTS[e.kind as keyof typeof EFFECTS].fps ?? FPS))
    const fps = Math.min(wanted, lowPower ? LOW_POWER_FPS : FPS)
    let frames = 0
    const drawAt = (t: number, still: boolean): void => {
      const w = window.innerWidth
      const h = window.innerHeight
      const hour = hourOf(daylight)
      for (const [canvas, layer] of [[back.current, 'back'], [front.current, 'front']] as const) {
        const ctx = canvas?.getContext('2d')
        if (canvas === null || ctx === null || ctx === undefined) continue
        ctx.clearRect(0, 0, w, h)
        for (const e of canvasEffects) {
          const effect = EFFECTS[e.kind as keyof typeof EFFECTS]
          if (effect.layer !== layer) continue
          effect.draw(ctx, { t, w, h, still, hour }, {
            intensity: e.intensity * intensity, speed: e.speed, density: e.density,
            color: colors.get(e.color ?? 'accent') ?? '#ffffff',
          })
        }
        // Counted for the tests, which check that "motion off" really means no new frames.
        canvas.dataset.frames = String((frames += 1))
      }
    }

    let raf: number | null = null
    let timer: number | null = null
    let last = 0
    let blurredAt: number | null = document.hasFocus() ? null : performance.now()
    const moving = (): boolean => animated
    let refresh: number | null = null
    const drawStill = (): void => {
      size()
      drawAt(0, true)
      if (lowPower && glass !== null && back.current !== null) stretch(back.current)
      if (refresh !== null) window.clearTimeout(refresh)
      refresh = daylight === 'follow' && canvasEffects.some((e) => e.kind === 'daylight') ? window.setTimeout(drawStill, STILL_REFRESH_MS) : null
    }
    const tick = (now: number): void => {
      raf = null
      if (document.hidden) return
      if (blurredAt !== null && now - blurredAt > BLUR_PAUSE_MS) return
      // Held while a divider is dragged: a new effects frame on top of the re-layout made dragging a
      // frame or three late on animated themes.
      const dragging = document.body.classList.contains('resizing-active')
      if (!dragging && now - last >= 1000 / fps) { last = now; drawAt(now / 1000, false) }
      next()
    }
    const next = (): void => {
      if (fps > TIMER_FPS) raf = requestAnimationFrame(tick)
      else timer = window.setTimeout(() => { timer = null; raf = requestAnimationFrame(tick) }, 1000 / fps)
    }
    const idle = (): boolean => raf === null && timer === null
    const stop = (): void => {
      if (raf !== null) cancelAnimationFrame(raf)
      if (timer !== null) window.clearTimeout(timer)
      raf = null
      timer = null
    }
    const start = (): void => {
      stop()
      if (!moving()) { drawStill(); return }
      size()
      raf = requestAnimationFrame(tick)
    }
    const onFocus = (): void => { blurredAt = null; if (!moving()) drawStill(); else if (idle()) raf = requestAnimationFrame(tick) }
    const onBlur = (): void => { blurredAt = performance.now() }
    const onVisibility = (): void => { if (!document.hidden && idle() && moving()) raf = requestAnimationFrame(tick) }
    const onTheme = (): void => { readColors(); if (!moving()) drawStill() }

    start()
    window.addEventListener('resize', start)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener(THEME_CHANGE_EVENT, onTheme)
    return () => {
      stop()
      if (refresh !== null) window.clearTimeout(refresh)
      window.removeEventListener('resize', start)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener(THEME_CHANGE_EVENT, onTheme)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `signature` stands in for the effects array, a new object every render
  }, [signature, animated, intensity, glass?.blur, glass?.saturation, daylight, lowPower])

  if (canvasEffects.length === 0) return null
  return (
    <>
      {hasBack && <canvas ref={back} className="theme-effects theme-effects-back" data-testid="theme-effects-back" aria-hidden="true" />}
      {hasFront && <canvas ref={front} className="theme-effects theme-effects-front" data-testid="theme-effects-front" aria-hidden="true" />}
    </>
  )
}
