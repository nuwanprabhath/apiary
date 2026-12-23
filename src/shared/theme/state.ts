import type { ThemeSpec } from './spec'
import type { ThemeModel } from './models'

/** A theme the user saved (see main/theme/themeStore.ts). Its spec has been validated. */
export interface SavedTheme {
  id: string
  name: string
  /** What it was generated from, when it was generated; null for a copy of another theme. */
  prompt: string | null
  createdAt: number
  spec: ThemeSpec
}

/** What the daylight effect shows: the time it is, or one moment of the day held still. */
export const DAYLIGHT_MODES = ['follow', 'dawn', 'day', 'dusk', 'night'] as const
export type DaylightMode = typeof DAYLIGHT_MODES[number]

export interface ThemeOptions {
  /** Whether effects move. Off draws a still frame — as does the OS asking for reduced motion. */
  animated: boolean
  /** A multiplier on every effect's intensity, 0–1. */
  intensity: number
  daylight: DaylightMode
  /** Which Claude model designs themes. */
  model: ThemeModel
}

/** A theme Claude designed, validated in main; `note` says what validation changed, if anything. */
export interface ThemeGenerateResult {
  spec: ThemeSpec
  note: string | null
}

/** Everything the Themes screen and every window's styling need, pushed on every change. */
export interface ThemeState {
  /** A saved theme's id, a `builtin:*` id, or null for Apiary's own look. */
  activeId: string | null
  /** What to apply: the active theme's spec — or null for the original look, including in safe mode. */
  active: ThemeSpec | null
  saved: SavedTheme[]
  builtins: Array<{ id: string; spec: ThemeSpec }>
  options: ThemeOptions
  /** Started with `--safe-theme`: the original look for this run, whatever is saved. */
  safeMode: boolean
}
