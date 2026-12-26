import type { JSX } from 'react'

/**
 * A setting's own button. While `busy` it refuses a press but is not `disabled`, which would drop
 * the keyboard's focus to the page.
 */
export function ActionButton({ testId, label, busyLabel, busy, disabled, title, onPress }: {
  testId: string
  label: string
  busyLabel: string
  busy: boolean
  disabled?: boolean
  title?: string
  onPress: () => void
}): JSX.Element {
  return (
    <button className="btn" data-testid={testId} title={title} disabled={disabled} aria-disabled={busy} onClick={() => { if (!busy) onPress() }}>
      {busy ? busyLabel : label}
    </button>
  )
}
