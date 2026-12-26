import type { JSX } from 'react'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { RemoteAccessSetting } from './RemoteAccessSetting'
import { isLinux } from '../../../ui/platform'
import { OpenAtLoginSetting } from './OpenAtLoginSetting'
import { type DraftEdit, draftSwitch } from '../controls/draftFields'
import { ProofingLanguageSelect } from '../controls/ProofingLanguageSelect'

export function GeneralSection(
  { draft, patch, machineHost }: DraftEdit & { machineHost: string | null },
): JSX.Element {
  return (
    <>
      {machineHost === null && <WindowsGroup draft={draft} patch={patch} />}
      {machineHost === null && <ComputerGroup draft={draft} patch={patch} />}
      <SettingGroup title="Remote access">
        {machineHost === null
          ? <RemoteAccessSetting draft={draft} patch={patch} />
          : <RemoteAccessReadOnly host={machineHost} on={draft.remoteAccess} />}
      </SettingGroup>
    </>
  )
}

function WindowsGroup({ draft, patch }: DraftEdit): JSX.Element {
  return (
    <SettingGroup title="Windows">
      <CheckboxSetting
        {...draftSwitch('confirmCloseWindowWithTabs', { draft, patch })}
        label="Ask before closing a window with more than one tab"
        help="When you close it by its X, as a browser does. File → Reopen Closed Window brings it back either way."
      />
      <CheckboxSetting
        {...draftSwitch('systemTitleBar', { draft, patch })}
        label="Use the system title bar"
        help="In place of Apiary&apos;s own title bar and menus, for a window manager that does not get on with them. Applies to windows opened after the change; restart Apiary to apply it to this one."
      />
      {isLinux() && <XWaylandSetting draft={draft} patch={patch} />}
    </SettingGroup>
  )
}

function ComputerGroup({ draft, patch }: DraftEdit): JSX.Element {
  return (
    <SettingGroup title="This computer">
      <OpenAtLoginSetting draft={draft} patch={patch} />
      <SettingRow
        as="label" label="Proofing language"
        help="The dictionary for spelling underlines and suggestions, from when you save. No effect on macOS, which uses the languages in System Settings."
        control={<ProofingLanguageSelect draft={draft} patch={patch} />}
      />
    </SettingGroup>
  )
}

/**
 * Remote access on the work machine's view: its state only. Turning it off from here would cut the
 * connection this window runs on, so the switch is not offered.
 */
function RemoteAccessReadOnly({ host, on }: { host: string; on: boolean }): JSX.Element {
  return (
    <SettingRow
      testId="remote-access-readonly" label="Remote access"
      help={`${on ? `On: ${host} serves its sessions to other machines over SSH.` : 'Off.'} This window runs over it, so it cannot be turned off from here.`}
    />
  )
}

/** Linux on a Wayland desktop: run through XWayland, so windows come back on their own monitors. */
function XWaylandSetting(edit: DraftEdit): JSX.Element {
  return (
    <CheckboxSetting
      {...draftSwitch('linuxXWayland', edit)}
      label="Bring windows back on their own monitors (XWayland)"
      help="On a Wayland desktop apps cannot place their windows, so they would all come back on one screen. Through XWayland each returns where it was, at its size, maximised if it was. Text can look slightly soft with fractional scaling, and keys can repeat on their own when the desktop is busy. Off, Apiary runs as a Wayland app. Applies the next time Apiary starts."
    />
  )
}
