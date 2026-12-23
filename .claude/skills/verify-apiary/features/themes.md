# Themes

Built-in and generated themes recolour the app and live terminals; Liquid Glass is the default for
a new install, "original" the pre-glass look the test suite uses.

## Sub-features

- Theme cards (`[data-testid="theme-card"][data-theme-id="builtin:matrix"]`, `data-active`).
- Reset (`theme-reset`), safe mode (`theme-safe-mode`), View → Reset Theme (menu id `reset-theme`).
- Effects with a back layer (`theme-effects-back`).
- All windows switch together.
- The working animation and its colour (`busy-animation-<id>`, `busy-color-<id>`, `data-active`),
  saved at once to `settings.json` (`busyAnimation`, `busyAnimationColor`).
- Describe a theme for Claude to make (`theme-describe`, `theme-generate`), then refine, keep or
  discard it in the preview bar (`theme-preview-bar`); save, rename and delete themes.
- A remote window's Settings hides Themes: they belong to the screen.
- The current theme's panel: `theme-current`, `theme-current-name`, `theme-save-as`, `theme-rename`.
  A saved theme's card has `theme-card-rename` and `theme-delete`.
- A generated preview's bar: `theme-preview-name`, `theme-refine`, `theme-history-back` / `-forward`,
  `theme-keep`, `theme-preview-save-as`, `theme-discard`; while it works `theme-generating` and
  `theme-generate-cancel`, and `theme-generate-error` on failure.
- Options: `theme-model`, `theme-animated`, `setting-motion` (saved to settings.json), `theme-intensity`,
  and for a theme with daylight (Liquid Glass) Light, `theme-daylight` (`follow` the clock, `dawn`, `day`,
  `dusk`, `night`; kept in `themes.json`).

## How to get to it (user POV)

Settings → Themes.

## Driving it with launchApiary

```ts
const h = await launchApiary({ realDefaultTheme: true }) // or omit for "original"
// open settings as in settings.md, then:
await h.page.getByTestId('settings-nav-themes').click()
await h.page.locator('[data-testid="theme-card"][data-theme-id="builtin:matrix"]').click()
await expect.poll(() => h.page.evaluate(() =>
  getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())).toBe('#22ff5aff')
```

Proof: CSS custom properties on `:root`, a screenshot, and the theme kept after `relaunchApiary(h)`.

## Gotchas

- The harness defaults to the original theme (`APIARY_DEFAULT_THEME=original`); pass
  `realDefaultTheme: true` for what users see first.
- Liquid Glass draws its own light behind an opaque window, and by default that follows the clock: set
  `theme-daylight` before comparing two screenshots.
