import type { JSX, ReactNode } from 'react'
import type { NewSessionInfo } from '@shared/types'
import type { ProviderId } from '@shared/domain/ids'
import { ASSISTANT_PROVIDER, type ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS, type ProviderField } from '@shared/providers'
import { usePrivacy } from '../../../state/privacyStore'
import { useProviderInfo } from '../../../state/providersStore'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { PreviewTag } from '../../../ui/PreviewTag'
import { ProviderBadge } from '../../../ui/ProviderBadge'
import { SettingGroup, SettingRow, SwitchBox } from '../../../ui/SettingRows'
import { shownFields, useAgentPages } from '../agentPages'
import { modeHelp, ModelSelect, ModeSelect, offeredModels, OVERRIDE_ROWS, OverrideSelect, startMenusSwitch } from '../controls/agentControls'
import type { SettingsView } from '../controls/ownControls'
import { type ProviderEdit, readinessText, STATE_TEXT, useProviderEdit, useProviderSwitch } from '../controls/providerSwitch'
import { AccountsSection } from './AccountsSection'
import { PluginRow } from './PluginsSection'
import { ConsentState, State } from './PrivacyState'
import type { ProgramCheck } from './useProgramCheck'

interface Props {
  id: ProviderId
  view: SettingsView
  /** A login session an account started: the window opens it as a tab. */
  onLoginStarted: (info: NewSessionInfo) => void
  onOpenSection: (id: string) => void
}

/** Settings → Agents → one agent. What it shows is its descriptor's `fields`, as far as the agent can do them now. */
export function AgentPage({ id, view, onLoginStarted, onOpenSection }: Props): JSX.Element {
  const fields = shownFields(useProviderInfo(id), useAgentPages(view.machineHost))
  const program = fields.find((f) => f.kind === 'program')
  const sessions = fields.filter((f) => f.kind === 'model' || f.kind === 'mode' || f.kind === 'override' || f.kind === 'startMenus')
  const meter = fields.find((f) => f.kind === 'meter')
  const plugin = view.plugins.find((p) => p.id === meter?.pluginId)
  return (
    <ErrorBoundary compact label={`${PROVIDERS[id].text.label} settings`}>
      <div className="settings-groups" data-testid={`provider-block-${id}`}>
        <UseGroup id={id} view={view} programHelp={program?.help} />
        {sessions.length > 0 && (
          <SettingGroup title="Sessions">
            {sessions.map((f) => <SessionRow key={f.kind === 'override' ? f.key : f.kind} id={id} view={view} field={f} />)}
          </SettingGroup>
        )}
        {fields.some((f) => f.kind === 'accounts') && <AccountsSection agent={id} onLoginStarted={onLoginStarted} />}
        {plugin !== undefined && (
          <SettingGroup title="Usage meter"><PluginRow plugin={plugin} draft={view.draft} patch={view.patch} /></SettingGroup>
        )}
        {fields.some((f) => f.kind === 'helpersRead') && <HelpersReadGroup id={id} onOpenSection={onOpenSection} />}
      </div>
    </ErrorBoundary>
  )
}

/** What was agreed to in Privacy, which is where it is changed. */
function HelpersReadGroup({ id, onOpenSection }: Pick<Props, 'id' | 'onOpenSection'>): JSX.Element {
  const status = usePrivacy()
  const consent = PROVIDERS[id].helpersRead
  const helpers = `${PROVIDERS[ASSISTANT_PROVIDER].text.label}’s helpers`
  return (
    <SettingGroup title="Privacy">
      <SettingRow
        testId={`agent-helpers-read-${id}`} label={`${helpers} may read its sessions`}
        help={consent === null ? 'Regent, the other residents and background summaries leave them out.' : 'Regent, the other residents and background summaries.'}
        control={consent === null || consent === 'free' ? <State on={consent !== null}>{consent === null ? 'Never' : 'Allowed'}</State> : (
          <>
            <ConsentState status={status} feature={consent} />
            <button className="btn quiet small" data-testid={`agent-privacy-${id}`} onClick={() => { onOpenSection('privacy') }}>Privacy</button>
          </>
        )}
      />
    </SettingGroup>
  )
}

/** What `preview` means to the person who may switch it on. */
const PREVIEW_NOTE = 'A preview: written from its documentation and not yet tried with the real program.'

/** `programHelp` is undefined while the agent has no program row: it is off. */
function UseGroup({ id, view, programHelp }: { id: ProviderId; view: SettingsView; programHelp: string | undefined }): JSX.Element {
  const edit = useProviderEdit(view)
  const { info, program, toggle } = useProviderSwitch(id, edit, true)
  const { status, minimumVersion, text: { label, about } } = PROVIDERS[id]
  const preview = status === 'preview'
  return (
    <SettingGroup>
      <SettingRow
        as="label" help={preview ? `${PREVIEW_NOTE} ${about}` : about}
        label={<span className="provider-setting-name"><Badge id={id} />Use {label}<PreviewTag provider={id} /></span>}
        control={<SwitchBox {...toggle} />}
      >
        <Outcome edit={edit} />
      </SettingRow>
      <SettingRow
        label="State"
        control={<span className="settings-help" role="status" data-testid={`provider-state-${id}`}>{agentStateText(info, program)}</span>}
      />
      {programHelp !== undefined && (
        <ProgramRow id={id} program={program} help={minimumVersion === null ? programHelp : `${programHelp} Version ${minimumVersion} or newer.`} />
      )}
    </SettingGroup>
  )
}

const agentStateText = (info: ProviderInfo, program: ProgramCheck): ReactNode =>
  (info.enabled ? readinessText(info.id, program) : STATE_TEXT[info.readiness](info.id, info.version))

/** The name beside it says who it is. */
const Badge = ({ id }: { id: ProviderId }): JSX.Element => <span aria-hidden="true"><ProviderBadge provider={id} /></span>

/** What a change also did, and why one was not saved. */
function Outcome({ edit: { note, failure } }: { edit: ProviderEdit }): JSX.Element | null {
  if (note === null && failure === null) return null
  return (
    <>
      {note !== null && <span className="settings-help" role="status">{note}</span>}
      {failure !== null && <span className="settings-help remote-pairing-error" role="alert">{failure}</span>}
    </>
  )
}

function ProgramRow({ id, program, help }: { id: ProviderId; program: ProgramCheck; help: string }): JSX.Element {
  const field = `provider-path-${id}`
  const failed = program.error !== null
  return (
    <SettingRow label={<label htmlFor={field}>Program path</label>} help={<span id={`${field}-help`}>{help}</span>}>
      <div className="provider-path-line">
        <input
          id={field} className="search" data-testid={field} spellCheck={false}
          aria-invalid={failed} aria-describedby={failed ? `${field}-error ${field}-help` : `${field}-help`}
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
      {failed && <span id={`${field}-error`} className="settings-help remote-pairing-error" role="alert">{program.error}</span>}
    </SettingRow>
  )
}

type SessionField = Extract<ProviderField, { kind: 'model' | 'mode' | 'override' | 'startMenus' }>

function SessionRow({ id, view, field }: { id: ProviderId; view: SettingsView; field: SessionField }): JSX.Element {
  const edit = useProviderEdit(view)
  const info = useProviderInfo(id)
  if (field.kind === 'startMenus') {
    const { toggle, help } = startMenusSwitch(id, edit)
    return (
      <SettingRow as="label" label="Show in start menus" help={help} disabled={toggle.disabled === true} control={<SwitchBox {...toggle} />}>
        <Outcome edit={edit} />
      </SettingRow>
    )
  }
  const { label, help, control } = choiceRow({ id, edit }, field, info)
  return <SettingRow as="label" label={label} help={help} control={control}><Outcome edit={edit} /></SettingRow>
}

function choiceRow(
  props: { id: ProviderId; edit: ProviderEdit }, field: Exclude<SessionField, { kind: 'startMenus' }>, info: ProviderInfo,
): { label: string; help: string; control: ReactNode } {
  switch (field.kind) {
    case 'model': return { label: 'Default model', help: offeredModels(info).help, control: <ModelSelect {...props} /> }
    case 'mode': return { label: 'Default permission mode', help: modeHelp(field.own), control: <ModeSelect {...props} /> }
    case 'override': return { ...OVERRIDE_ROWS[field.key], control: <OverrideSelect {...props} field={field.key} /> }
  }
}
