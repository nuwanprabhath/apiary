import type { JSX } from 'react'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import type { DraftEdit } from '../controls/draftFields'
import { useOpenAtLogin } from '../controls/openAtLogin'

export function OpenAtLoginSetting(edit: DraftEdit): JSX.Element {
  const { installed, toggle } = useOpenAtLogin(edit)
  return (
    <CheckboxSetting
      {...toggle}
      label="Start Apiary when I log in"
      help={installed ? 'Apiary opens by itself when you sign in to this computer.' : 'Only in an installed Apiary.'}
    />
  )
}
