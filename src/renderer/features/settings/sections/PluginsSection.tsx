import type { JSX } from 'react'
import type { AppSettingsPayload, PluginInfoPayload } from '@shared/api'
import { SettingGroup, SettingRow, SwitchBox } from '../../../ui/SettingRows'
import { PluginField } from '../fields/PluginField'

/**
 * `plugins` is loaded once by the dialog shell, not by this section — see SearchSection's
 * comment for why sections that could own their async state still take it as a prop here: the
 * shell fetches it once on open, and scoping the fetch to this section's own mount would refetch
 * on every visit instead.
 */
export function PluginsSection(
  { draft, patch, plugins }: {
    draft: AppSettingsPayload
    patch: (fields: Partial<AppSettingsPayload>) => void
    plugins: PluginInfoPayload[]
  },
): JSX.Element {
  if (plugins.length === 0) return <p className="empty">No plugins are installed.</p>
  return (
    <SettingGroup>
      {plugins.map((plugin) => {
        const enabled = draft.plugins[plugin.id] ?? plugin.enabled
        const values = { ...plugin.values, ...draft.pluginSettings[plugin.id] }
        const setValue = (key: string, value: string | number | boolean): void => {
          patch({
            pluginSettings: {
              ...draft.pluginSettings,
              [plugin.id]: { ...values, [key]: value },
            },
          })
        }
        return (
          <SettingRow
            key={plugin.id} testId={`plugin-${plugin.id}`} as="label"
            label={plugin.name} help={plugin.description}
            control={(
              <SwitchBox
                testId={`setting-plugin-${plugin.id}`} checked={enabled}
                onChange={(on) => { patch({ plugins: { ...draft.plugins, [plugin.id]: on } }) }}
              />
            )}
            // Only while it is on: configuring something switched off is a question nobody asked.
            dependent={enabled && plugin.fields.length > 0 && plugin.fields.map((field) => (
              <PluginField
                key={field.key}
                pluginId={plugin.id}
                field={field}
                value={values[field.key] ?? field.default}
                onChange={(value) => { setValue(field.key, value) }}
              />
            ))}
          />
        )
      })}
    </SettingGroup>
  )
}
