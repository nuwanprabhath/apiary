/** That the agent behind a helper cannot run here, with the way to set it up. Nothing while it can. */
import type { JSX } from 'react'
import { type HelperKind, useHelperReady } from '../state/helperReady'
import { SettingGroup, SettingRow } from './SettingRows'

export function HelperNotice({ kind, onSetUp }: {
  kind: HelperKind
  /** Run first: a dialog closes itself, so Settings does not open behind it. */
  onSetUp?: () => void
}): JSX.Element | null {
  const helper = useHelperReady(kind)
  if (helper.ready) return null
  return (
    <SettingGroup testId="helper-notice">
      <SettingRow
        label={<span className="settings-needs-you" role="status">{helper.reason}</span>}
        control={(
          <button type="button" className="btn small" data-testid="helper-set-up" onClick={() => { onSetUp?.(); helper.setUp() }}>
            Set it up
          </button>
        )}
      />
    </SettingGroup>
  )
}
