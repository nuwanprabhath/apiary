import type { AppSettingsPayload } from '@shared/api'
import { SETTINGS, type SettingKey } from '@shared/settings/schema'
import { saveInstantSetting, type SettingsDraft } from '../../../state/settingsStore'
import { surface } from '../../../state/policy'

/** The dialog's draft and how a control changes it. */
export interface DraftEdit {
  draft: SettingsDraft
  patch: (fields: Partial<SettingsDraft>) => void
}

type KeysHolding<T> = { [K in keyof SettingsDraft]: SettingsDraft[K] extends T ? K : never }[keyof SettingsDraft]

interface SwitchSpec {
  testId: string
  read: (draft: SettingsDraft) => boolean
  write: (on: boolean) => Partial<SettingsDraft>
  /** Another setting makes this one meaningless. */
  disabled?: (draft: SettingsDraft) => boolean
  /** One of the `INSTANT_SETTINGS`: stored as it is switched, not by the dialog's Save. */
  saveAtOnce?: (on: boolean) => Promise<void>
  /** Not offered on the work machine's view of a remote window. */
  thisMachineOnly?: true
}

const booleanSwitch = (key: KeysHolding<boolean>, testId: string, more: Pick<SwitchSpec, 'disabled' | 'saveAtOnce' | 'thisMachineOnly'> = {}): SwitchSpec =>
  ({ testId, read: (d) => d[key], write: (on) => ({ [key]: on }), ...more })

/** Every switch that edits the draft: its section and its search result both draw it from here. */
const SWITCHES = {
  autoImportAll: booleanSwitch('autoImportAll', 'setting-auto-import-all'),
  autoImportInterval: {
    testId: 'setting-auto-import-interval-enabled',
    read: (d) => d.autoImportIntervalMinutes !== null,
    write: (on) => ({ autoImportIntervalMinutes: on ? 5 : null }),
  },
  searchChatContent: booleanSwitch('searchChatContent', 'setting-search-chat-content'),
  searchSessionNotes: booleanSwitch('searchSessionNotes', 'setting-search-session-notes'),
  revealActiveInSidebar: booleanSwitch('revealActiveInSidebar', 'setting-reveal-active'),
  recentSectionEnabled: booleanSwitch('recentSectionEnabled', 'setting-recent-enabled'),
  hideOldSessionsEnabled: booleanSwitch('hideOldSessionsEnabled', 'setting-hide-old-enabled'),
  terminalMinimalPrompt: booleanSwitch('terminalMinimalPrompt', 'setting-terminal-minimal-prompt'),
  terminalShortenPath: booleanSwitch('terminalShortenPath', 'setting-terminal-shorten-path', { disabled: (d) => d.terminalMinimalPrompt }),
  transcriptChat: booleanSwitch('transcriptChat', 'setting-transcript-chat'),
  newSessionsInChat: booleanSwitch('newSessionsInChat', 'setting-new-sessions-in-chat', { disabled: (d) => !d.transcriptChat }),
  hideToolCallIo: booleanSwitch('hideToolCallIo', 'setting-hide-tool-call-io'),
  autoContinue: booleanSwitch('autoContinue', 'setting-auto-continue'),
  confirmCloseWindowWithTabs: booleanSwitch('confirmCloseWindowWithTabs', 'setting-confirm-close-window', {
    saveAtOnce: (on) => saveInstantSetting({ confirmCloseWindowWithTabs: on }),
  }),
  systemTitleBar: booleanSwitch('systemTitleBar', 'setting-system-title-bar'),
  linuxXWayland: booleanSwitch('linuxXWayland', 'setting-linux-xwayland'),
  openAtLogin: booleanSwitch('openAtLogin', 'setting-open-at-login', { saveAtOnce: (on) => saveInstantSetting({ openAtLogin: on }) }),
  // Turning it off from a window that runs over it would cut that window off.
  remoteAccess: booleanSwitch('remoteAccess', 'setting-remote-access', { thisMachineOnly: true }),
  remoteAccessPairing: booleanSwitch('remoteAccessPairing', 'setting-remote-pairing', { thisMachineOnly: true }),
  updateAutomaticChecks: booleanSwitch('updateAutomaticChecks', 'setting-update-automatic'),
  updateAutoDownload: booleanSwitch('updateAutoDownload', 'setting-update-auto-download'),
  updateAllowPrerelease: booleanSwitch('updateAllowPrerelease', 'setting-update-prerelease'),
  updateResumeInterrupted: booleanSwitch('updateResumeInterrupted', 'setting-update-resume-interrupted'),
  updateResumeAfterCrash: booleanSwitch('updateResumeAfterCrash', 'setting-update-resume-after-crash'),
  diagnosticsEnabled: booleanSwitch('diagnosticsEnabled', 'setting-diagnostics-enabled'),
} satisfies Record<string, SwitchSpec>

export type DraftSwitchId = keyof typeof SWITCHES

interface SwitchProps {
  testId: string
  checked: boolean
  disabled: boolean
  onChange: (on: boolean) => void
}

/** The props of a draft switch, for `CheckboxSetting` or a bare `SwitchBox`. */
export function draftSwitch(id: DraftSwitchId, { draft, patch }: DraftEdit): SwitchProps {
  const spec: SwitchSpec = SWITCHES[id]
  return {
    testId: spec.testId,
    checked: spec.read(draft),
    disabled: spec.disabled?.(draft) ?? false,
    onChange: (on) => {
      patch(spec.write(on))
      if (spec.saveAtOnce !== undefined) surface(spec.saveAtOnce(on), 'Could not save the setting')
    },
  }
}

export const offeredOnWorkMachine = (id: DraftSwitchId): boolean => {
  const spec: SwitchSpec = SWITCHES[id]
  return spec.thisMachineOnly !== true
}

const NUMBERS = {
  autoImportIntervalMinutes: { testId: 'setting-auto-import-interval', unit: 'minutes' },
  recentSectionHours: { testId: 'setting-recent-hours', unit: 'hours' },
  hideOldSessionsDays: { testId: 'setting-hide-old-days', unit: 'days' },
  terminalPathSegments: { testId: 'setting-terminal-path-segments', unit: 'folders' },
  updateCheckIntervalHours: { testId: 'setting-update-interval', unit: 'hours' },
  logRetentionDays: { testId: 'setting-log-retention-days', unit: 'days' },
  logMaxSizeMb: { testId: 'setting-log-max-size', unit: 'MB' },
} satisfies Partial<Record<SettingKey, { testId: string; unit: string }>>

export type DraftNumberKey = keyof typeof NUMBERS

interface DraftNumberProps {
  testId: string
  unit: string
  min: number
  max: number
  value: number
  onChange: (value: number) => void
}

/** The props of a draft number, for `NumberSetting` or a bare `NumberInput`. */
export function draftNumber(key: DraftNumberKey, { draft, patch }: DraftEdit): DraftNumberProps {
  const { min, max } = SETTINGS[key].range
  const value: AppSettingsPayload[DraftNumberKey] = draft[key]
  return { ...NUMBERS[key], min, max, value: value ?? min, onChange: (n) => { patch({ [key]: n }) } }
}
