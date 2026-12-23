import type { JSX } from 'react'
import type { AppSettingsPayload } from '@shared/api'
import { SETTINGS } from '@shared/settings/schema'
import { SettingGroup } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { NumberSetting } from '../fields/NumberSetting'

/** Check-interval presets, in minutes. */
const INTERVAL_PRESETS = [1, 5, 15, 30, 60]

export function SessionsSection(
  { draft, patch }: { draft: AppSettingsPayload; patch: (fields: Partial<AppSettingsPayload>) => void },
): JSX.Element {
  const intervalEnabled = draft.autoImportIntervalMinutes !== null

  return (
    <SettingGroup>
      <CheckboxSetting
        testId="setting-auto-import-all"
        checked={draft.autoImportAll}
        onChange={(checked) => { patch({ autoImportAll: checked }) }}
        label="Automatically import all sessions"
        help="Every session Apiary finds is added without you picking it, on startup and at each rescan. The import dialog stays, with nothing left in it to choose."
      />
      <CheckboxSetting
        testId="setting-auto-import-interval-enabled"
        checked={intervalEnabled}
        onChange={(checked) => { patch({ autoImportIntervalMinutes: checked ? 5 : null }) }}
        label="Check for new sessions periodically"
        help="Apiary already notices session files as they change. This also finds sessions you start in a terminal outside the app, without pressing Refresh."
        dependent={intervalEnabled && (
          <NumberSetting
            testId="setting-auto-import-interval"
            label="Every"
            unit="minutes"
            min={SETTINGS.autoImportIntervalMinutes.range.min}
            max={SETTINGS.autoImportIntervalMinutes.range.max}
            value={draft.autoImportIntervalMinutes ?? 5}
            onChange={(n) => { patch({ autoImportIntervalMinutes: n }) }}
            presets={INTERVAL_PRESETS.map((m) => ({
              value: m, testId: `setting-interval-preset-${String(m)}`, label: `${String(m)}m`,
            }))}
          />
        )}
      />
    </SettingGroup>
  )
}
