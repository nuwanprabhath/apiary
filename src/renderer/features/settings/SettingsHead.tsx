import type { JSX } from 'react'

/** The pane's title and the line under it. It stays put while the settings below it scroll. */
export function SettingsHead({ title, blurb }: { title: string; blurb: string }): JSX.Element {
  return (
    <header className="settings-head">
      <h3 className="settings-title">{title}</h3>
      <p className="settings-blurb">{blurb}</p>
    </header>
  )
}
