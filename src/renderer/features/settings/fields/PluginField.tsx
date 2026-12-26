import type { JSX } from 'react'
import type { PluginSettingFieldPayload } from '@shared/api'
import { SettingRow, SwitchBox } from '../../../ui/SettingRows'

type FieldValue = string | number | boolean

interface FieldProps {
  pluginId: string
  field: PluginSettingFieldPayload
  value: FieldValue
  onChange: (value: FieldValue) => void
}

const testIdOf = ({ pluginId, field }: Pick<FieldProps, 'pluginId' | 'field'>): string => `plugin-setting-${pluginId}-${field.key}`

/** The control alone. `name` is for one outside its setting's `<label>`; `short` for a text field beside its words. */
export function PluginFieldInput({ pluginId, field, value, onChange, name, short }: FieldProps & { name?: string; short?: true }): JSX.Element {
  const testId = testIdOf({ pluginId, field })
  if (field.kind === 'boolean') {
    return <SwitchBox testId={testId} name={name} checked={typeof value === 'boolean' ? value : field.default} onChange={onChange} />
  }
  if (field.kind === 'number') {
    return (
      <input
        className="search settings-number" data-testid={testId} aria-label={name} type="number" min={field.min} max={field.max} value={String(value)}
        onChange={(e) => {
          const n = Number(e.target.value)
          onChange(Number.isFinite(n) ? n : field.default)
        }}
      />
    )
  }
  return (
    <input
      id={testId} className={short === true ? 'search settings-short' : 'search'} data-testid={testId} aria-label={name} type="text"
      placeholder={field.placeholder} value={String(value)} onChange={(e) => { onChange(e.target.value) }}
    />
  )
}

/**
 * One plugin setting, drawn from what the plugin declared, inside the plugin's own row.
 *
 * Everything about the Plugins section is generic: a plugin that adds a field gets a working,
 * consistent control here without the dialog knowing what the field means. Adding a new *kind* of
 * field is the only thing that touches this file.
 */
export function PluginField(props: FieldProps): JSX.Element {
  const { field } = props
  const input = <PluginFieldInput {...props} />
  if (field.kind === 'string') {
    return <SettingRow label={<label htmlFor={testIdOf(props)}>{field.label}</label>} help={field.help}>{input}</SettingRow>
  }
  return <SettingRow as="label" label={field.label} help={field.help} control={input} />
}
