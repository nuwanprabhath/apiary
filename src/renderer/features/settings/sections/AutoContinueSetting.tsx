import type { JSX } from 'react'
import type { SettingsDraft } from '../../../state/settingsStore'
import { CheckboxSetting } from '../fields/CheckboxSetting'

/** The global auto continue; a chat's own choice in its chat settings wins over it. */
export function AutoContinueSetting({ draft, patch }: { draft: SettingsDraft; patch: (fields: Partial<SettingsDraft>) => void }): JSX.Element {
  return (
    <CheckboxSetting
      testId="setting-auto-continue"
      checked={draft.autoContinue}
      onChange={(checked) => { patch({ autoContinue: checked }) }}
      label="Auto continue after a usage limit"
      help={(
        <>
          When a chat stops at your 5-hour or weekly limit, Apiary sends &ldquo;continue&rdquo; 2
          minutes after the limit resets &mdash; even after a restart. No Claude usage is spent to
          decide this. Each chat can choose for itself in its chat settings.
        </>
      )}
    />
  )
}
