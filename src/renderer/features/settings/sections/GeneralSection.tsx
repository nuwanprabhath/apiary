import { type JSX, useEffect, useState } from 'react'
import { spellingLanguages } from '../../../state/spelling'
import type { SettingsDraft } from '../../../state/settingsStore'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { RemoteAccessSetting } from './RemoteAccessSetting'
import { isLinux } from '../../../ui/platform'
import { saveInstantSetting } from '../../../state/settingsStore'
import { surface } from '../../../state/policy'
import { OpenAtLoginSetting } from './OpenAtLoginSetting'
import { AutoContinueSetting } from './AutoContinueSetting'

export function GeneralSection(
  { draft, patch, machineHost }: { draft: SettingsDraft; patch: (fields: Partial<SettingsDraft>) => void; machineHost: string | null },
): JSX.Element {
  return (
    <>
      <SettingGroup title="Claude">
        <SettingRow
          label={<label htmlFor="claude-bin">Path to the claude binary</label>}
          help={(
            <>
              Set this only if resuming fails with &quot;claude: command not found&quot;. Run <code>which claude</code> in
              your shell to find it.
            </>
          )}
        >
          <input
            className="search"
            data-testid="claude-bin-input"
            id="claude-bin"
            placeholder="Leave empty to use PATH"
            value={draft.claudeBin ?? ''}
            onChange={(e) => { patch({ claudeBin: e.target.value }) }}
          />
        </SettingRow>
      </SettingGroup>
      <ChatGroup draft={draft} patch={patch} />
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

type GroupProps = { draft: SettingsDraft; patch: (fields: Partial<SettingsDraft>) => void }

function ChatGroup({ draft, patch }: GroupProps): JSX.Element {
  return (
    <SettingGroup title="Chat">
      <CheckboxSetting
        testId="setting-transcript-chat"
        checked={draft.transcriptChat}
        onChange={(checked) => { patch({ transcriptChat: checked }) }}
        label="Run sessions as a chat, like the VS Code extension"
        help="Messages sent from a session&apos;s Chat tab stream their replies there, and tools ask for permission there. A session runs as a chat or in its terminal, not both: opening its terminal stops the chat, and the conversation carries on where it was."
        dependent={(
          <CheckboxSetting
            testId="setting-new-sessions-in-chat"
            checked={draft.newSessionsInChat}
            disabled={!draft.transcriptChat}
            onChange={(checked) => { patch({ newSessionsInChat: checked }) }}
            label="Open new sessions in the chat"
            help="A session started with + opens on its Chat tab instead of its terminal, and your first message starts it."
          />
        )}
      />
      <CheckboxSetting
        testId="setting-hide-tool-call-io"
        checked={draft.hideToolCallIo}
        onChange={(checked) => { patch({ hideToolCallIo: checked }) }}
        label="Hide tool calls in the chat"
        help="Leaves out the boxes showing what Claude ran and what came back. This is where each Chat tab starts; its own &quot;Hide tool calls&quot; switch changes only what you are looking at."
      />
      <AutoContinueSetting draft={draft} patch={patch} />
    </SettingGroup>
  )
}

function WindowsGroup({ draft, patch }: GroupProps): JSX.Element {
  return (
    <SettingGroup title="Windows">
      <CheckboxSetting
        testId="setting-confirm-close-window"
        checked={draft.confirmCloseWindowWithTabs}
        onChange={(checked) => {
          patch({ confirmCloseWindowWithTabs: checked })
          surface(saveInstantSetting({ confirmCloseWindowWithTabs: checked }), 'Could not save the setting')
        }}
        label="Ask before closing a window with more than one tab"
        help="When you close it by its X, as a browser does. File → Reopen Closed Window brings it back either way."
      />
      <CheckboxSetting
        testId="setting-system-title-bar"
        checked={draft.systemTitleBar}
        onChange={(checked) => { patch({ systemTitleBar: checked }) }}
        label="Use the system title bar"
        help="In place of Apiary&apos;s own title bar and menus, for a window manager that does not get on with them. Applies to windows opened after the change; restart Apiary to apply it to this one."
      />
      {isLinux() && <XWaylandSetting checked={draft.linuxXWayland} onChange={(checked) => { patch({ linuxXWayland: checked }) }} />}
    </SettingGroup>
  )
}

function ComputerGroup({ draft, patch }: GroupProps): JSX.Element {
  const [languages, setLanguages] = useState<string[]>([])
  useEffect(() => { void spellingLanguages().then(setLanguages) }, [])
  // A saved language this machine no longer has stays listed, so the select shows what is saved.
  const saved = draft.proofingLanguage
  const proofingOptions = saved === 'system' || languages.includes(saved) ? languages : [...languages, saved]
  return (
    <SettingGroup title="This computer">
      <OpenAtLoginSetting checked={draft.openAtLogin} onChange={(checked) => { patch({ openAtLogin: checked }) }} />
      <SettingRow
        as="label" label="Proofing language"
        help="The dictionary for spelling underlines and suggestions, from when you save. No effect on macOS, which uses the languages in System Settings."
        control={(
          <select
            className="theme-model"
            data-testid="proofing-language-select"
            value={saved}
            onChange={(e) => { patch({ proofingLanguage: e.target.value }) }}
          >
            <option value="system">Follow the system language</option>
            {proofingOptions.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        )}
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
function XWaylandSetting({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }): JSX.Element {
  return (
    <CheckboxSetting
      testId="setting-linux-xwayland"
      checked={checked}
      onChange={onChange}
      label="Bring windows back on their own monitors (XWayland)"
      help="On a Wayland desktop apps cannot place their windows, so they would all come back on one screen. Through XWayland each returns where it was, at its size, maximised if it was. Text can look slightly soft with fractional scaling, and keys can repeat on their own when the desktop is busy. Off, Apiary runs as a Wayland app. Applies the next time Apiary starts."
    />
  )
}
