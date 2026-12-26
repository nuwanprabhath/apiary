import type { JSX } from 'react'
import type { PluginInfoPayload } from '@shared/api'
import { SettingGroup, SettingRow, SwitchBox } from '../../../ui/SettingRows'
import { PluginField } from '../fields/PluginField'
import { agentOfMeter } from '../../../state/agentSection'
import { useAgentPages } from '../agentPages'
import type { DraftEdit } from '../controls/draftFields'
import { pluginEdit } from '../controls/pluginEdit'

/**
 * `plugins` is loaded once by the dialog shell, not by this section — see SearchSection's
 * comment for why sections that could own their async state still take it as a prop here: the
 * shell fetches it once on open, and scoping the fetch to this section's own mount would refetch
 * on every visit instead.
 */
export function PluginsSection(
  { draft, patch, plugins, machineHost }: DraftEdit & { plugins: PluginInfoPayload[]; machineHost: string | null },
): JSX.Element {
  const pages = useAgentPages(machineHost)
  // A usage meter is on its agent's page, where there is one.
  const here = plugins.filter(({ id }) => !pages.some((p) => p.id === agentOfMeter(id)))
  if (here.length === 0) return <p className="empty">No plugins are installed.</p>
  return <SettingGroup>{here.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} draft={draft} patch={patch} />)}</SettingGroup>
}

export function PluginRow({ plugin, draft, patch }: DraftEdit & { plugin: PluginInfoPayload }): JSX.Element {
  const { enabled, setEnabled, valueOf, setValue } = pluginEdit(plugin, { draft, patch })
  return (
    <SettingRow
      testId={`plugin-${plugin.id}`} as="label"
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
}
