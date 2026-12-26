import type { JSX } from 'react'
import { SwitchBox } from '../../../ui/SettingRows'
import { NumberInput } from '../fields/NumberSetting'
import { PluginFieldInput } from '../fields/PluginField'
import type { SettingControl, SettingEntry } from '../settingEntry'
import { AgentControl } from './agentControls'
import { ControlSlot } from './ControlSlot'
import { draftNumber, draftSwitch, offeredOnWorkMachine } from './draftFields'
import { OWN_CONTROLS, type SettingsView } from './ownControls'
import { pluginEdit } from './pluginEdit'

type ControlOf<K extends string> = Extract<SettingControl, Record<K, unknown>>

function DraftSwitch({ control, view, name }: { control: ControlOf<'switch'>; view: SettingsView; name: string }): JSX.Element | null {
  if (view.machineHost !== null && !offeredOnWorkMachine(control.switch)) return null
  const toggle = draftSwitch(control.switch, view)
  const number = control.number === undefined || !toggle.checked || toggle.disabled ? null : draftNumber(control.number, view)
  return (
    <ControlSlot>
      {number !== null && <><NumberInput {...number} name={`${name}, ${number.unit}`} /><span className="settings-unit">{number.unit}</span></>}
      <SwitchBox {...toggle} name={name} />
    </ControlSlot>
  )
}

/** A plugin's own switch, or one of its fields: like its section, only while the plugin is on. */
function PluginControl({ control, view, name }: { control: ControlOf<'plugin'>; view: SettingsView; name: string }): JSX.Element | null {
  const plugin = view.plugins.find((p) => p.id === control.plugin)
  if (plugin === undefined) return null
  const { enabled, setEnabled, valueOf, setValue } = pluginEdit(plugin, view)
  if (control.field === undefined) {
    return <ControlSlot><SwitchBox testId={`setting-plugin-${plugin.id}`} checked={enabled} onChange={setEnabled} name={name} /></ControlSlot>
  }
  const field = plugin.fields.find((f) => f.key === control.field)
  if (field === undefined || !enabled) return null
  return (
    <ControlSlot>
      <PluginFieldInput pluginId={plugin.id} field={field} value={valueOf(field)} onChange={(v) => { setValue(field.key, v) }} name={name} short />
    </ControlSlot>
  )
}

/** The setting's own control beside its search result, the one its section draws; nothing where the entry has none. */
export function ResultControl({ entry, view }: { entry: SettingEntry; view: SettingsView }): JSX.Element | null {
  const { control, label } = entry
  if (control === null) return null
  if ('switch' in control) return <DraftSwitch control={control} view={view} name={label} />
  if ('plugin' in control) return <PluginControl control={control} view={view} name={label} />
  if ('agent' in control) return <AgentControl id={control.agent} field={control.field} view={view} name={label} />
  const Own = OWN_CONTROLS[control.own]
  return <Own view={view} name={label} />
}
