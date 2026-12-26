/** What a person chooses for one agent: each control is drawn by its page and by its search result. */
import { type JSX, type ReactNode, useState } from 'react'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { CHAT_PERMISSION_MODE_LABELS } from '@shared/domain/chat'
import type { ProviderInfo } from '@shared/domain/provider'
import { type OverrideKey, PROVIDERS } from '@shared/providers'
import {
  effective, type ProviderOptions, type ProviderOptionsMap, startMenuAgents, withShownDefault,
} from '@shared/settings/providerOptions'
import { useProviderInfo } from '../../../state/providersStore'
import { fireAndForget } from '../../../ui/fireAndForget'
import { SwitchBox } from '../../../ui/SettingRows'
import { ControlSlot } from './ControlSlot'
import type { DraftEdit } from './draftFields'
import { newDefaultText, type ProviderEdit, readinessText, useProviderEdit, useProviderSwitch } from './providerSwitch'

interface ControlProps {
  id: ProviderId
  edit: ProviderEdit
  /** The setting's label, where the control is not inside a `<label>` with it. */
  name?: string
}

interface Override {
  label: string
  help: string
  /** The values in the order they are offered, as a person reads them. */
  choices: ReadonlyArray<{ value: string; text: string; options: Pick<ProviderOptions, OverrideKey> }>
}
const eitherWay = (key: 'newInChat' | 'autoContinue', on: string, off: string): Override['choices'] => [
  { value: 'true', text: on, options: { [key]: true } }, { value: 'false', text: off, options: { [key]: false } },
]
export const OVERRIDE_ROWS: Record<OverrideKey, Override> = {
  openAs: {
    label: 'Run sessions as', help: 'A chat here, or its own program in a terminal.',
    choices: [{ value: 'chat', text: 'Chat', options: { openAs: 'chat' } }, { value: 'terminal', text: 'Terminal', options: { openAs: 'terminal' } }],
  },
  newInChat: {
    label: 'Open new sessions in', help: 'The tab a session started with + opens on. Needs sessions that run as a chat.',
    choices: eitherWay('newInChat', 'Chat', 'Terminal'),
  },
  autoContinue: {
    label: 'Auto continue after a usage limit', help: 'Each chat can still choose for itself in its chat settings.',
    choices: eitherWay('autoContinue', 'On', 'Off'),
  },
}

/** `options` with one agent's changed; an undefined value goes back to what holds for all agents. */
function withOptions(options: ProviderOptionsMap, id: ProviderId, change: { [K in keyof ProviderOptions]?: ProviderOptions[K] | undefined }): ProviderOptionsMap {
  const kept = Object.entries({ ...options[id], ...change }).filter(([, value]) => value !== undefined)
  return { ...options, [id]: Object.fromEntries(kept) }
}

export function OverrideSelect({ id, edit: { draft, save }, name, field }: ControlProps & { field: OverrideKey }): JSX.Element {
  const { choices } = OVERRIDE_ROWS[field]
  const textOf = (value: unknown): string => choices.find((c) => c.value === String(value))?.text ?? ''
  const own = draft.providerOptions[id]?.[field]
  return (
    <select
      className="theme-model" data-testid={`provider-${field}-${id}`} aria-label={name} value={own === undefined ? '' : String(own)}
      disabled={field === 'newInChat' && effective(draft, id, 'openAs') === 'terminal'}
      onChange={(e) => {
        const picked = choices.find((c) => c.value === e.target.value)?.options ?? { [field]: undefined }
        fireAndForget(save({ providerOptions: withOptions(draft.providerOptions, id, picked) }), 'app')
      }}
    >
      <option value="">{`Same as All agents (${textOf(effective(draft, 'unknown', field))})`}</option>
      {choices.map((c) => <option key={c.value} value={c.value}>{c.text}</option>)}
    </select>
  )
}

export function ModelSelect({ id, edit: { draft, save }, name }: ControlProps): JSX.Element {
  const { offered } = offeredModels(useProviderInfo(id))
  const value = draft.providers[id].defaultModel
  // A saved model that is no longer offered stays listed, so the select shows what is saved.
  const missing = value !== null && !offered.some((m) => m.value === value)
  return (
    <select
      className="theme-model" data-testid={`provider-model-${id}`} aria-label={name} value={value ?? ''}
      onChange={(e) => {
        const defaultModel = e.target.value === '' ? null : e.target.value
        fireAndForget(save({ providers: { ...draft.providers, [id]: { ...draft.providers[id], defaultModel } } }), 'app')
      }}
    >
      <option value="">Its own default</option>
      {offered.map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}
      {missing && <option value={value}>{value}</option>}
    </select>
  )
}

export function ModeSelect({ id, edit: { draft, save }, name }: ControlProps): JSX.Element {
  const offered = useProviderInfo(id).capabilities.chat?.permissionModes ?? []
  const value = draft.providerOptions[id]?.defaultMode
  // One the agent does not have now stays listed, so the select shows what is saved.
  const modes = value === undefined || offered.includes(value) ? offered : [...offered, value]
  return (
    <select
      className="theme-model" data-testid={`provider-mode-${id}`} aria-label={name} value={value ?? ''}
      onChange={(e) => {
        const defaultMode = modes.find((m) => m === e.target.value)
        fireAndForget(save({ providerOptions: withOptions(draft.providerOptions, id, { defaultMode }) }), 'app')
      }}
    >
      <option value="">Its own default</option>
      {modes.map((m) => <option key={m} value={m}>{CHAT_PERMISSION_MODE_LABELS[m]}</option>)}
    </select>
  )
}

export const modeHelp = (own: string): string => `When none is picked for a chat. Its own default: ${own}.`

export function offeredModels({ id, models }: ProviderInfo): { offered: ReadonlyArray<{ value: string; displayName: string }>; help: string } {
  const offered = models ?? PROVIDERS[id].knownModels.filter((m) => m.value !== 'default')
  return { offered, help: offered.length === 0 ? 'Its models are listed once a chat has run.' : 'For new chats.' }
}

/** Whether the start menus offer the agent. The last one they offer stays: a new session needs an agent. */
export function startMenusSwitch(id: ProviderId, { draft, save, setNote }: ProviderEdit): { toggle: Parameters<typeof SwitchBox>[0]; help: string } {
  const offered = startMenuAgents(PROVIDER_IDS.filter((p) => draft.providers[p].enabled), draft.providerOptions)
  const last = offered.length === 1 && offered[0] === id
  const onChange = (on: boolean): void => {
    const providerOptions = withOptions(draft.providerOptions, id, { showInStartMenus: on ? undefined : false })
    const { defaultProvider } = withShownDefault({ ...draft, providerOptions })
    setNote(defaultProvider === draft.defaultProvider ? null : newDefaultText(defaultProvider))
    fireAndForget(save({ providerOptions, defaultProvider }), 'app')
  }
  return {
    toggle: { testId: `provider-startMenus-${id}`, checked: offered.includes(id), disabled: last, onChange },
    help: last
      ? 'It is the only agent they show, so it cannot be hidden.'
      : 'Hidden, its sessions stay listed and can be resumed.',
  }
}

export type AgentControlId = 'use' | 'model' | 'mode' | 'startMenus' | OverrideKey

function Slot({ edit, note, children }: { edit: ProviderEdit; note?: ReactNode; children: ReactNode }): JSX.Element {
  return <ControlSlot note={edit.failure ?? edit.note ?? note}>{children}</ControlSlot>
}

/** Switched on here, it says whether its program was found, as its page would. */
function UseAgent({ id, edit, name }: Required<ControlProps>): JSX.Element {
  const { info, program, toggle } = useProviderSwitch(id, edit, false)
  const [switched, setSwitched] = useState(false)
  return (
    <Slot edit={edit} note={switched && info.enabled ? readinessText(id, program) : null}>
      <SwitchBox {...toggle} name={name} onChange={(on) => { setSwitched(true); toggle.onChange(on) }} />
    </Slot>
  )
}

function StartMenus({ id, edit, name }: Required<ControlProps>): JSX.Element {
  const { toggle, help } = startMenusSwitch(id, edit)
  return <Slot edit={edit} note={toggle.disabled === true ? help : null}><SwitchBox {...toggle} name={name} /></Slot>
}

/** The control beside a search result. */
export function AgentControl({ id, field, view, name }: { id: ProviderId; field: AgentControlId; view: DraftEdit; name: string }): JSX.Element {
  const props = { id, edit: useProviderEdit(view), name }
  if (field === 'use') return <UseAgent {...props} />
  if (field === 'startMenus') return <StartMenus {...props} />
  if (field === 'model') return <Slot edit={props.edit}><ModelSelect {...props} /></Slot>
  return <Slot edit={props.edit}>{field === 'mode' ? <ModeSelect {...props} /> : <OverrideSelect {...props} field={field} />}</Slot>
}
