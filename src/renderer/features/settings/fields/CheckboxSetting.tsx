import type { JSX, ReactNode } from 'react'
import { SettingRow, SwitchBox } from '../../../ui/SettingRows'

interface Props {
  testId: string
  label: ReactNode
  help: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}

/** An on/off setting: its row is the checkbox's label. `dependent` are the settings that need it, inside its row. */
export function CheckboxSetting({ testId, label, help, checked, onChange, disabled, dependent }: Props & { dependent?: ReactNode }): JSX.Element {
  return (
    <SettingRow
      as="label" label={label} help={help} disabled={disabled} dependent={dependent}
      control={<SwitchBox testId={testId} checked={checked} disabled={disabled} onChange={onChange} />}
    />
  )
}

/** One of a list to tick in a dialog (a consent, a suggestion): a box before its words, not a switch. */
export function TickOption({ testId, label, help, checked, onChange }: Props): JSX.Element {
  return (
    <label className="settings-tick">
      <input type="checkbox" data-testid={testId} checked={checked} onChange={(e) => { onChange(e.target.checked) }} />
      <span className="settings-row-text">
        <strong className="settings-label">{label}</strong>
        <span className="settings-help">{help}</span>
      </span>
    </label>
  )
}
