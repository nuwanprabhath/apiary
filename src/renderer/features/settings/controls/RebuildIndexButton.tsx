import type { JSX } from 'react'
import type { SettingsDraft } from '../../../state/settingsStore'
import { ActionButton } from './ActionButton'

export function RebuildIndexButton({ draft, rebuilding, onRebuild }: { draft: SettingsDraft; rebuilding: boolean; onRebuild: () => void }): JSX.Element {
  return (
    <ActionButton
      testId="search-rebuild" label="Rebuild index" busyLabel="Rebuilding…" busy={rebuilding}
      disabled={!draft.searchChatContent && !draft.searchSessionNotes} onPress={onRebuild}
    />
  )
}
