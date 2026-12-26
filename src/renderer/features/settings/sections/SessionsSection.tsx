import type { JSX } from 'react'
import { SettingGroup } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { NumberSetting } from '../fields/NumberSetting'
import { type DraftEdit, draftNumber, draftSwitch } from '../controls/draftFields'

/** Check-interval presets, in minutes. */
const INTERVAL_PRESETS = [1, 5, 15, 30, 60]

export function SessionsSection({ draft, patch }: DraftEdit): JSX.Element {
  const intervalEnabled = draft.autoImportIntervalMinutes !== null

  return (
    <SettingGroup>
      <CheckboxSetting
        {...draftSwitch('autoImportAll', { draft, patch })}
        label="Automatically import all sessions"
        help="Every session Apiary finds is added without you picking it, on startup and at each rescan. The import dialog stays, with nothing left in it to choose."
      />
      <CheckboxSetting
        {...draftSwitch('autoImportInterval', { draft, patch })}
        label="Check for new sessions periodically"
        help="Apiary already notices session files as they change. This also finds sessions you start in a terminal outside the app, without pressing Refresh."
        dependent={intervalEnabled && (
          <NumberSetting
            {...draftNumber('autoImportIntervalMinutes', { draft, patch })}
            label="Every"
            presets={INTERVAL_PRESETS.map((m) => ({
              value: m, testId: `setting-interval-preset-${String(m)}`, label: `${String(m)}m`,
            }))}
          />
        )}
      />
    </SettingGroup>
  )
}
