import type { JSX } from 'react'
import type { AppSettingsPayload } from '@shared/api'
import { SETTINGS } from '@shared/settings/schema'
import { SettingGroup } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { NumberSetting } from '../fields/NumberSetting'

export function SidebarSection(
  { draft, patch }: { draft: AppSettingsPayload; patch: (fields: Partial<AppSettingsPayload>) => void },
): JSX.Element {
  return (
    <SettingGroup>
      <CheckboxSetting
        testId="setting-reveal-active"
        checked={draft.revealActiveInSidebar}
        onChange={(checked) => { patch({ revealActiveInSidebar: checked }) }}
        label="Reveal the open session in the sidebar"
        help="Switching to a tab scrolls the sidebar to that session and highlights it. Off leaves the sidebar where you left it."
      />
      <CheckboxSetting
        testId="setting-recent-enabled"
        checked={draft.recentSectionEnabled}
        onChange={(checked) => { patch({ recentSectionEnabled: checked }) }}
        label="Show a Recent section"
        help="Lists sessions worked in recently, below Pinned, so one you just left is a click away."
        dependent={draft.recentSectionEnabled && (
          <NumberSetting
            testId="setting-recent-hours"
            label="Within the last"
            unit="hours"
            min={SETTINGS.recentSectionHours.range.min}
            max={SETTINGS.recentSectionHours.range.max}
            value={draft.recentSectionHours}
            onChange={(n) => { patch({ recentSectionHours: n }) }}
          />
        )}
      />
      <CheckboxSetting
        testId="setting-hide-old-enabled"
        checked={draft.hideOldSessionsEnabled}
        onChange={(checked) => { patch({ hideOldSessionsEnabled: checked }) }}
        label="Hide sessions not used for a while"
        help="They drop out of the sidebar. Search still finds them, and pinned or open sessions always show."
        dependent={draft.hideOldSessionsEnabled && (
          <NumberSetting
            testId="setting-hide-old-days"
            label="Not used in"
            unit="days"
            min={SETTINGS.hideOldSessionsDays.range.min}
            max={SETTINGS.hideOldSessionsDays.range.max}
            value={draft.hideOldSessionsDays}
            onChange={(n) => { patch({ hideOldSessionsDays: n }) }}
          />
        )}
      />
    </SettingGroup>
  )
}
