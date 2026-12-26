import type { JSX } from 'react'
import type { PluginInfoPayload } from '@shared/api'
import { SettingGroup, SettingRow, SwitchBox } from '../../../ui/SettingRows'
import { PluginField } from '../fields/PluginField'
import type { DraftEdit } from '../controls/draftFields'
import { pluginEdit } from '../controls/pluginEdit'

/**
 * `plugins` is loaded once by the dialog shell, not by this section — see SearchSection's
 * comment for why sections that could own their async state still take it as a prop here: the
 * shell fetches it once on open, and scoping the fetch to this section's own mount would refetch
 * on every visit instead.
 */
export function PluginsSection(
  { draft, patch, plugins }: DraftEdit & { plugins: PluginInfoPayload[] },
): JSX.Element {
  if (plugins.length === 0) return <p className="empty">No plugins are installed.</p>
  return (
    <SettingGroup>
      {plugins.map((plugin) => {
        const { enabled, setEnabled, valueOf, setValue } = pluginEdit(plugin, { draft, patch })
        return (
          <SettingRow
            key={plugin.id} testId={`plugin-${plugin.id}`} as="label"
            label={plugin.name} help={plugin.description}
            control={<SwitchBox testId={`setting-plugin-${plugin.id}`} checked={enabled} onChange={setEnabled} />}
            // Only while it is on: configuring something switched off is a question nobody asked.
            dependent={enabled && plugin.fields.length > 0 && plugin.fields.map((field) => (
              <PluginField
                key={field.key}
                pluginId={plugin.id}
                field={field}
                value={valueOf(field)}
                onChange={(value) => { setValue(field.key, value) }}
              />
            ))}
          />
        )
      })}
    </SettingGroup>
  )
}
