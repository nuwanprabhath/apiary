import { type ReactNode, useState } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderInfo, ProviderReadiness } from '@shared/domain/provider'
import { PROVIDERS, updateCommand } from '@shared/providers'
import { withShownDefault } from '@shared/settings/providerOptions'
import type { ProviderPrefs } from '@shared/settings/providers'
import { errorMessage } from '@shared/errors'
import { useProviderInfo } from '../../../state/providersStore'
import { saveInstantSetting, type SettingsDraft } from '../../../state/settingsStore'
import { fireAndForget } from '../../../ui/fireAndForget'
import { type ProgramCheck, useProgramCheck } from '../sections/useProgramCheck'
import type { DraftEdit } from './draftFields'

export const STATE_TEXT: Record<ProviderReadiness, (id: ProviderId, version: string | null) => ReactNode> = {
  checking: () => 'Checking…',
  ready: (_id, version) => (version === null ? 'Ready' : `Ready, ${version}`),
  off: () => 'Off',
  'not-found': () => 'Not found',
  'too-old': (id, version) => {
    const command = updateCommand(id)
    return (
      <>
        {version ?? 'This version'} is too old:{' '}
        {command === null ? 'update it the way you installed it' : <>run <code>{command}</code> in a terminal</>}, then check again
      </>
    )
  },
  'signed-out': (id) => <>Signed out: run <code>{PROVIDERS[id].text.command}</code> in a terminal</>,
  'not-available': () => 'Not available in this version',
}

export function readinessText(id: ProviderId, { shown, error }: ProgramCheck): ReactNode {
  if (shown === 'checking') return STATE_TEXT.checking(id, null)
  if (shown === 'unchecked') return error === null ? 'Press Check to look for it' : 'Not checked'
  return STATE_TEXT[shown.readiness](id, shown.version)
}

type Choices = Partial<Pick<SettingsDraft, 'providers' | 'providerOptions' | 'defaultProvider'>>

export interface ProviderEdit extends DraftEdit {
  /** Saved at once, and put in the draft so what the dialog shows is what is saved. */
  save: (choices: Choices) => Promise<void>
  /** What a change also did (another default). */
  note: string | null
  setNote: (note: string | null) => void
  failure: string | null
}

export function useProviderEdit({ draft, patch }: DraftEdit): ProviderEdit {
  const [note, setNote] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const save = async (choices: Choices): Promise<void> => {
    patch(choices)
    setFailure(null)
    try { await saveInstantSetting(choices) } catch (e) { setFailure(errorMessage(e)); throw e }
  }
  return { draft, patch, save, note, setNote, failure }
}

/** Said where switching off or hiding the default agent gave new sessions another. */
export const newDefaultText = (id: ProviderId): string => `New sessions now use ${PROVIDERS[id].text.label}.`

interface ProviderSwitch {
  info: ProviderInfo
  program: ProgramCheck
  savePrefs: (next: Partial<ProviderPrefs>) => Promise<void>
  toggle: { testId: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }
}

/** "Use ‹provider›" and its program. `lookOnOpen`: a provider that is on is looked for as this is drawn. */
export function useProviderSwitch(id: ProviderId, { draft, save, setNote }: ProviderEdit, lookOnOpen: boolean): ProviderSwitch {
  const info = useProviderInfo(id)
  const prefs = draft.providers[id]
  const withPrefs = (next: Partial<ProviderPrefs>): SettingsDraft['providers'] => ({ ...draft.providers, [id]: { ...prefs, ...next } })
  const savePrefs = (next: Partial<ProviderPrefs>): Promise<void> => save({ providers: withPrefs(next) })
  const program = useProgramCheck(id, info, prefs.binary ?? '', (binary) => savePrefs({ binary }), lookOnOpen)
  const onChange = (enabled: boolean): void => {
    setNote(null)
    if (enabled) { program.lookAfter(() => savePrefs({ enabled })); return }
    const providers = withPrefs({ enabled })
    const { defaultProvider } = withShownDefault({ ...draft, providers })
    if (defaultProvider !== draft.defaultProvider) setNote(newDefaultText(defaultProvider))
    fireAndForget(save({ providers, defaultProvider }), 'app')
  }
  return {
    info, program, savePrefs,
    toggle: {
      testId: `provider-switch-${id}`, checked: info.enabled,
      disabled: PROVIDERS[id].alwaysOn || info.readiness === 'not-available', onChange,
    },
  }
}
