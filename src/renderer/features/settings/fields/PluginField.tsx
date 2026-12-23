import type { JSX } from 'react'
import type { PluginSettingFieldPayload } from '@shared/api'
import { SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from './CheckboxSetting'

/**
 * One plugin setting, drawn from what the plugin declared, inside the plugin's own row.
 *
 * Everything about the Plugins section is generic: a plugin that adds a field gets a working,
 * consistent control here without the dialog knowing what the field means. Adding a new *kind* of
 * field is the only thing that touches this file.
 */
export function PluginField(
  { pluginId, field, value, onChange }: {
    pluginId: string
    field: PluginSettingFieldPayload
    value: string | number | boolean
    onChange: (value: string | number | boolean) => void
  },
): JSX.Element {
  const testId = `plugin-setting-${pluginId}-${field.key}`

  if (field.kind === 'boolean') {
    return (
      <CheckboxSetting
        testId={testId} label={field.label} help={field.help}
        checked={typeof value === 'boolean' ? value : field.default} onChange={onChange}
      />
    )
  }

  if (field.kind === 'number') {
    return (
      <SettingRow
        as="label" label={field.label} help={field.help}
        control={(
          <input
            className="search settings-number" data-testid={testId} type="number" min={field.min} max={field.max} value={String(value)}
            onChange={(e) => {
              const n = Number(e.target.value)
              onChange(Number.isFinite(n) ? n : field.default)
            }}
          />
        )}
      />
    )
  }

  return (
    <SettingRow label={<label htmlFor={testId}>{field.label}</label>} help={field.help}>
      <input
        id={testId} className="search" data-testid={testId} type="text" placeholder={field.placeholder}
        value={String(value)} onChange={(e) => { onChange(e.target.value) }}
      />
    </SettingRow>
  )
}
