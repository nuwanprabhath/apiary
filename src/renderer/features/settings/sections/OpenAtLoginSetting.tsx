import type { JSX } from 'react'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { saveInstantSetting } from '../../../state/settingsStore'
import { surface } from '../../../state/policy'
import { useUpdate } from '../../../state/updateStore'

/** "Start Apiary when I log in": only an installed Apiary can register itself, so a dev run shows it off. */
export function OpenAtLoginSetting({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }): JSX.Element {
  const update = useUpdate()
  const installed = update !== null && update.capability.kind !== 'unsupported'
  return (
    <CheckboxSetting
      testId="setting-open-at-login"
      checked={checked}
      disabled={!installed}
      onChange={(next) => {
        onChange(next)
        surface(saveInstantSetting({ openAtLogin: next }), 'Could not save the setting')
      }}
      label="Start Apiary when I log in"
      help={installed ? 'Apiary opens by itself when you sign in to this computer.' : 'Only in an installed Apiary.'}
    />
  )
}
