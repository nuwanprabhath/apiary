import type { JSX } from 'react'
import { CHAT_MODELS, type ChatModelInfo } from '@shared/domain/chat'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { PROVIDER_TEXT, UTILITY_PROVIDER, type ProviderInfo } from '@shared/domain/provider'
import { fireAndForget } from '../../../ui/fireAndForget'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { ProviderBadge } from '../../../ui/ProviderBadge'
import { SettingGroup, SettingRow, SwitchBox } from '../../../ui/SettingRows'
import { DefaultProviderSelect } from '../controls/DefaultProviderSelect'
import type { DraftEdit } from '../controls/draftFields'
import { PROVIDER_ABOUT } from '../controls/providerAbout'
import {
  PATH_IN_GENERAL, type ProviderEdit, readinessText, STATE_TEXT, useProviderEdit, useProviderSwitch,
} from '../controls/providerSwitch'
import type { ProgramCheck } from './useProgramCheck'

/** What can be picked before the provider has said which models it has. */
const KNOWN_MODELS: Record<ProviderId, readonly ChatModelInfo[]> = {
  claude: CHAT_MODELS.filter((m) => m.value !== 'default'), antigravity: [], codex: [],
}

interface Props extends DraftEdit {
  onOpenSection: (id: string) => void
}

/** Settings → Providers: each agent Apiary can run, and which one new sessions use. */
export function ProvidersSection({ draft, patch, onOpenSection }: Props): JSX.Element {
  const edit = useProviderEdit({ draft, patch })
  const { note, failure } = edit
  return (
    <ErrorBoundary compact label="Provider settings">
      <div className="settings-groups" data-testid="providers-section">
        <SettingGroup>
          <SettingRow
            as="label" label="New sessions use" help="Open sessions keep the agent they started with."
            control={<DefaultProviderSelect edit={edit} />}
          >
            {note !== null && <span className="settings-help" role="status">{note}</span>}
            {failure !== null && <span className="settings-help remote-pairing-error" role="alert">{failure}</span>}
          </SettingRow>
        </SettingGroup>
        {PROVIDER_IDS.map((id) => (
          <ProviderBlock key={id} id={id} edit={edit} onOpenSection={onOpenSection} />
        ))}
        <p className="settings-help settings-note">
          Themes, pets, summaries and residents use {PROVIDER_TEXT[UTILITY_PROVIDER].label}.
        </p>
      </div>
    </ErrorBoundary>
  )
}

interface BlockProps {
  id: ProviderId
  edit: ProviderEdit
  onOpenSection: (id: string) => void
}

function ProviderBlock({ id, edit, onOpenSection }: BlockProps): JSX.Element {
  const { info, program, savePrefs, toggle } = useProviderSwitch(id, edit, true)
  const { label } = PROVIDER_TEXT[id]
  return (
    <SettingGroup title={label} testId={`provider-block-${id}`}>
      <SettingRow
        as="label" help={PROVIDER_ABOUT[id]}
        label={<span className="provider-setting-name"><ProviderBadge provider={id} />Use {label}</span>}
        control={<SwitchBox {...toggle} />}
      />
      <SettingRow
        label="State"
        control={(
          <span className="settings-help" role="status" data-testid={`provider-state-${id}`}>
            {info.enabled ? readinessText(id, program) : STATE_TEXT[info.readiness](id, info.version)}
          </span>
        )}
      />
      {info.enabled && (PATH_IN_GENERAL[id]
        ? <GeneralPathRow id={id} path={edit.draft.claudeBin} onOpenSection={onOpenSection} />
        : <ProgramRow id={id} program={program} />)}
      {info.enabled && info.capabilities.chat?.models === true && (
        <ModelRow
          info={info} value={edit.draft.providers[id].defaultModel}
          onChange={(defaultModel) => { fireAndForget(savePrefs({ defaultModel }), 'app') }}
        />
      )}
      <LinksRow info={info} onOpenSection={onOpenSection} />
    </SettingGroup>
  )
}

function GeneralPathRow(
  { id, path, onOpenSection }: { id: ProviderId; path: string | null; onOpenSection: (id: string) => void },
): JSX.Element {
  return (
    <SettingRow
      label="Program" help={path === null || path === '' ? `${PROVIDER_TEXT[id].command}, found on your PATH` : path}
      control={(
        <button className="btn quiet small" data-testid={`provider-general-${id}`} onClick={() => { onOpenSection('general') }}>
          Change in General
        </button>
      )}
    />
  )
}

function ProgramRow({ id, program }: { id: ProviderId; program: ProgramCheck }): JSX.Element {
  return (
    <SettingRow label={<label htmlFor={`provider-path-${id}`}>Program path</label>}>
      <div className="provider-path-line">
        <input
          id={`provider-path-${id}`} className="search" data-testid={`provider-path-${id}`}
          placeholder={`Leave empty to find ${PROVIDER_TEXT[id].command} on your PATH`}
          value={program.typed}
          onChange={(e) => { program.setTyped(e.target.value) }}
          onBlur={program.checkIfChanged}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); program.check() } }}
        />
        {/* Pressing it must not blur the field first, or the path would be looked for twice. */}
        <button
          className="btn" data-testid={`provider-check-${id}`}
          onMouseDown={(e) => { e.preventDefault() }} onClick={program.check}
        >
          Check
        </button>
      </div>
      {program.error !== null && <span className="settings-help remote-pairing-error" role="alert">{program.error}</span>}
    </SettingRow>
  )
}

function ModelRow(
  { info, value, onChange }: { info: ProviderInfo; value: string | null; onChange: (model: string | null) => void },
): JSX.Element {
  const offered = info.models ?? KNOWN_MODELS[info.id]
  // A saved model that is no longer offered stays listed, so the select shows what is saved.
  const missing = value !== null && !offered.some((m) => m.value === value)
  return (
    <SettingRow
      as="label" label="Default model"
      help={offered.length === 0 ? 'Its models are listed once a chat has run.' : 'For new chats.'}
      control={(
        <select
          className="theme-model" data-testid={`provider-model-${info.id}`} value={value ?? ''}
          onChange={(e) => { onChange(e.target.value === '' ? null : e.target.value) }}
        >
          <option value="">Its own default</option>
          {offered.map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}
          {missing && <option value={value}>{value}</option>}
        </select>
      )}
    />
  )
}

/** Where the rest of a provider's settings live, for the providers that have them. */
function LinksRow({ info, onOpenSection }: { info: ProviderInfo; onOpenSection: (id: string) => void }): JSX.Element | null {
  const { customConfigDir, usageMeter } = info.capabilities.accounts
  if (info.readiness === 'not-available' || (!customConfigDir && !usageMeter)) return null
  return (
    <SettingRow
      label="Also"
      control={(
        <>
          {customConfigDir && (
            <button className="btn quiet small" data-testid={`provider-accounts-${info.id}`} onClick={() => { onOpenSection('accounts') }}>
              Accounts
            </button>
          )}
          {usageMeter && (
            <button className="btn quiet small" data-testid={`provider-meter-${info.id}`} onClick={() => { onOpenSection('plugins') }}>
              Usage meter
            </button>
          )}
        </>
      )}
    />
  )
}
