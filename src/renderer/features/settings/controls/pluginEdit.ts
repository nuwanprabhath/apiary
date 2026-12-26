import type { PluginInfoPayload } from '@shared/api'
import type { DraftEdit } from './draftFields'

interface PluginEdit {
  enabled: boolean
  setEnabled: (on: boolean) => void
  valueOf: (field: PluginInfoPayload['fields'][number]) => string | number | boolean
  setValue: (key: string, value: string | number | boolean) => void
}

/** One plugin's switch and settings, as the draft has them. */
export function pluginEdit(plugin: PluginInfoPayload, { draft, patch }: DraftEdit): PluginEdit {
  const values = { ...plugin.values, ...draft.pluginSettings[plugin.id] }
  return {
    enabled: draft.plugins[plugin.id] ?? plugin.enabled,
    setEnabled: (on) => { patch({ plugins: { ...draft.plugins, [plugin.id]: on } }) },
    valueOf: (field) => values[field.key] ?? field.default,
    setValue: (key, value) => { patch({ pluginSettings: { ...draft.pluginSettings, [plugin.id]: { ...values, [key]: value } } }) },
  }
}
