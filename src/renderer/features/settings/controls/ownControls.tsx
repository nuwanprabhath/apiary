import { type JSX, useState } from 'react'
import type { PluginInfoPayload, UpdateStatusPayload } from '@shared/api'
import type { ThemeOptions } from '@shared/theme/state'
import { SwitchBox } from '../../../ui/SettingRows'
import { useThemeState } from '../../../theme/useTheme'
import {
  AnimatedSwitch, DaylightSelect, hasDaylight, IntensityRange, MotionSelect, ThemeModelSelect,
} from '../../../theme/ThemeOptionsRows'
import { NumberInput } from '../fields/NumberSetting'
import { useLimitResetKnown } from '../providerPresence'
import { ControlSlot } from './ControlSlot'
import { DefaultAccountSelect } from './DefaultAccountSelect'
import { DefaultProviderSelect } from './DefaultProviderSelect'
import { OpenLogFolderButton, useHeapSnapshot } from './diagnosticsControls'
import { type DraftEdit, draftNumber, draftSwitch } from './draftFields'
import { useOpenAtLogin } from './openAtLogin'
import { usePetCommands, usePetsSwitch } from './petsSwitch'
import { ProofingLanguageSelect } from './ProofingLanguageSelect'
import { readinessText, useProviderEdit, useProviderSwitch } from './providerSwitch'
import { ReadOtherAccountsSwitch, useReadOtherAccountsOffered } from './ReadOtherAccountsSwitch'
import { RebuildIndexButton } from './RebuildIndexButton'
import { CheckNowButton, useUpdateCheck } from './updateCheck'

/** What the dialog holds that a control may need. */
export interface SettingsView extends DraftEdit {
  update: UpdateStatusPayload | null
  plugins: PluginInfoPayload[]
  rebuilding: boolean
  onRebuild: () => void
  /** The work machine's name while the dialog edits its settings; null on this machine's. */
  machineHost: string | null
}

interface OwnControlProps {
  view: SettingsView
  /** The setting's label: the row's words are a button here, not the control's `<label>`. */
  name: string
}

function OpenAtLogin({ view, name }: OwnControlProps): JSX.Element | null {
  const { toggle } = useOpenAtLogin(view)
  return view.machineHost === null ? <ControlSlot><SwitchBox {...toggle} name={name} /></ControlSlot> : null
}

function AutoContinue({ view, name }: OwnControlProps): JSX.Element | null {
  return useLimitResetKnown() ? <ControlSlot><SwitchBox {...draftSwitch('autoContinue', view)} name={name} /></ControlSlot> : null
}

/** Its section shows the limits only while the log is on. */
function LogLimits({ view }: OwnControlProps): JSX.Element | null {
  if (!view.draft.diagnosticsEnabled) return null
  const days = draftNumber('logRetentionDays', view)
  const size = draftNumber('logMaxSizeMb', view)
  return (
    <ControlSlot>
      <NumberInput {...days} name="Days to keep logs" /><span className="settings-unit">{days.unit}</span>
      <NumberInput {...size} name="Most disk space for logs, in MB" /><span className="settings-unit">{size.unit}</span>
    </ControlSlot>
  )
}

function CheckNow({ view }: OwnControlProps): JSX.Element {
  const { checking, result, check } = useUpdateCheck()
  return <ControlSlot note={result}><CheckNowButton update={view.update} checking={checking} check={check} /></ControlSlot>
}

function HeapSnapshot(): JSX.Element {
  const { button, saved } = useHeapSnapshot()
  return <ControlSlot note={saved}>{button}</ControlSlot>
}

function DefaultAccount({ name }: OwnControlProps): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  return <ControlSlot note={error}><DefaultAccountSelect onError={setError} name={name} /></ControlSlot>
}

function ReadOtherAccounts(): JSX.Element | null {
  const [error, setError] = useState<string | null>(null)
  return useReadOtherAccountsOffered() ? <ControlSlot note={error}><ReadOtherAccountsSwitch onError={setError} /></ControlSlot> : null
}

function PetsEnabled({ name }: OwnControlProps): JSX.Element | null {
  const { error, run } = usePetCommands()
  const toggle = usePetsSwitch(run)
  return toggle === null ? null : <ControlSlot note={error}><SwitchBox {...toggle} name={name} /></ControlSlot>
}

function DefaultProvider({ view, name }: OwnControlProps): JSX.Element {
  const edit = useProviderEdit(view)
  return <ControlSlot note={edit.failure}><DefaultProviderSelect edit={edit} name={name} /></ControlSlot>
}

/** Switched on here, it says whether its program was found, as its section would. */
function UseAntigravity({ view, name }: OwnControlProps): JSX.Element {
  const edit = useProviderEdit(view)
  const { info, program, toggle } = useProviderSwitch('antigravity', edit, false)
  const [switched, setSwitched] = useState(false)
  const found = switched && info.enabled ? readinessText('antigravity', program) : null
  return (
    <ControlSlot note={edit.failure ?? edit.note ?? found}>
      <SwitchBox {...toggle} name={name} onChange={(on) => { setSwitched(true); toggle.onChange(on) }} />
    </ControlSlot>
  )
}

function Daylight({ name }: OwnControlProps): JSX.Element | null {
  const theme = useThemeState()
  return hasDaylight(theme) ? <ControlSlot><DaylightSelect options={theme.options} name={name} /></ControlSlot> : null
}

type ThemeOption = (props: { options: ThemeOptions; name: string }) => JSX.Element
const themeOption = (Option: ThemeOption) => function ThemeOptionControl({ name }: OwnControlProps): JSX.Element {
  return <ControlSlot><Option options={useThemeState().options} name={name} /></ControlSlot>
}

/** The controls that are more than a value of the draft. A setting not offered right now draws nothing. */
export const OWN_CONTROLS = {
  openAtLogin: OpenAtLogin,
  autoContinue: AutoContinue,
  logLimits: LogLimits,
  checkNow: CheckNow,
  heapSnapshot: HeapSnapshot,
  defaultAccount: DefaultAccount,
  readOtherAccounts: ReadOtherAccounts,
  petsEnabled: PetsEnabled,
  defaultProvider: DefaultProvider,
  useAntigravity: UseAntigravity,
  daylight: Daylight,
  openLogFolder: () => <ControlSlot><OpenLogFolderButton /></ControlSlot>,
  rebuildIndex: ({ view }) => <ControlSlot><RebuildIndexButton {...view} /></ControlSlot>,
  proofingLanguage: ({ view, name }) => <ControlSlot><ProofingLanguageSelect draft={view.draft} patch={view.patch} name={name} /></ControlSlot>,
  themeModel: themeOption(ThemeModelSelect),
  themeAnimated: themeOption(AnimatedSwitch),
  themeIntensity: themeOption(IntensityRange),
  motion: ({ name }) => <ControlSlot><MotionSelect name={name} /></ControlSlot>,
} satisfies Record<string, (props: OwnControlProps) => JSX.Element | null>

export type OwnControlId = keyof typeof OWN_CONTROLS
