import type { JSX } from 'react'
import { SettingGroup } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { NumberSetting } from '../fields/NumberSetting'
import { type DraftEdit, draftNumber, draftSwitch } from '../controls/draftFields'

export function SidebarSection({ draft, patch }: DraftEdit): JSX.Element {
  return (
    <SettingGroup>
      <CheckboxSetting
        {...draftSwitch('revealActiveInSidebar', { draft, patch })}
        label="Reveal the open session in the sidebar"
        help="Switching to a tab scrolls the sidebar to that session and highlights it. Off leaves the sidebar where you left it."
      />
      <CheckboxSetting
        {...draftSwitch('recentSectionEnabled', { draft, patch })}
        label="Show a Recent section"
        help="Lists sessions worked in recently, below Pinned, so one you just left is a click away."
        dependent={draft.recentSectionEnabled && (
          <NumberSetting
            {...draftNumber('recentSectionHours', { draft, patch })}
            label="Within the last"
          />
        )}
      />
      <CheckboxSetting
        {...draftSwitch('hideOldSessionsEnabled', { draft, patch })}
        label="Hide sessions not used for a while"
        help="They drop out of the sidebar. Search still finds them, and pinned or open sessions always show."
        dependent={draft.hideOldSessionsEnabled && (
          <NumberSetting
            {...draftNumber('hideOldSessionsDays', { draft, patch })}
            label="Not used in"
          />
        )}
      />
    </SettingGroup>
  )
}
