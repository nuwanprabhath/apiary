import { type JSX, useEffect, useRef, useState } from 'react'
import { dutyStatusText } from '@shared/residentSchedule'
import type { ResidentConfig, ResidentKindInfo, ResidentStatus } from '@shared/domain/residents'
import { saveInstantSetting, useAppSettings } from '../../../state/settingsStore'
import { hasSeveralAccounts, useAccounts } from '../../../state/accountsStore'
import { useResidents } from '../../../state/residentsStore'
import {
  addResident, clearRevealedResidentCard, updateResident, useResidentKinds, useRevealedResidentCard,
} from '../../../state/residentSettings'
import { CycleRow, DigestPausedLine, LookbackField, OptionFields, PermissionModeSelect } from './ResidentCardFields'
import { clearResident, runConfirmedAction, redigestResident } from '../../../state/residentChat'
import { openResidentPopup } from '../../../state/residentPopup'
import { describeError } from '../../../ui/errors'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { Modal } from '../../../ui/Modal'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { Switch } from '../../../ui/Switch'
import { useHeldText } from '../openEdits'
import { DayToggles, TimeSelect } from '../fields/ScheduleControls'

const MAX_NAME = 40
const RESIDENT_MODELS: [string, string][] = [
  ['default', 'Default'], ['sonnet', 'Sonnet'], ['opus', 'Opus'], ['haiku', 'Haiku'], ['claude-fable-5-1', 'Fable'],
]
const DIGEST_MODELS: [string, string][] = [['haiku', 'Haiku (recommended)'], ['sonnet', 'Sonnet']]
const PAUSE_LEVELS: [number, string][] = [
  [0, 'Never'], [50, '50% of the 5-hour limit'], [60, '60% of the 5-hour limit'], [70, '70% of the 5-hour limit'],
  [80, '80% of the 5-hour limit'], [90, '90% of the 5-hour limit'],
]

type Confirming =
  | { kind: 'clear' | 'redigest'; id: string; name: string }
  | { kind: 'action'; id: string; name: string; actionId: string; label: string; question: string }

/** The preset options, plus the stored value as its own option when it is not one of them. */
function Options<T extends string | number>({ choices, value }: { choices: [T, string][]; value: T }): JSX.Element {
  return (
    <>
      {choices.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      {!choices.some(([v]) => v === value) && <option value={value}>{String(value)}</option>}
    </>
  )
}

/** The dialog's title, text and OK button for what is being confirmed. */
function confirmWords(c: Confirming): { title: string; text: string; ok: string; danger: boolean } {
  if (c.kind === 'action') return { title: `${c.label} for ${c.name}?`, text: c.question, ok: c.label, danger: true }
  if (c.kind === 'clear') return { title: `Clear ${c.name}'s chat history?`, text: 'The conversation is deleted from this Mac. Your sessions are untouched.', ok: 'Clear history', danger: true }
  return { title: `Re-digest everything for ${c.name}?`, text: 'Every session is read again and summarised, which uses Claude quota and can take a while.', ok: 'Re-digest', danger: false }
}

function ConfirmDialog({ confirming, onCancel, onOk }: { confirming: Confirming; onCancel: () => void; onOk: () => void }): JSX.Element {
  const words = confirmWords(confirming)
  return (
    <ErrorBoundary label="This dialog">
      <Modal
        testId="resident-confirm-dialog"
        titleId="resident-confirm-title"
        onClose={onCancel}
        initialFocusSelector='[data-testid="resident-confirm-cancel"]'
      >
        <h2 id="resident-confirm-title">{words.title}</h2>
        <p>{words.text}</p>
        <div className="modal-actions">
          <button className="btn quiet" data-testid="resident-confirm-cancel" onClick={onCancel}>Cancel</button>
          <button className={`btn ${words.danger ? 'danger' : 'primary'}`} data-testid="resident-confirm-ok" onClick={onOk}>
            {words.ok}
          </button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}

/** A name saved on blur or Enter; an empty one goes back to the saved name. Until then an open edit (`openEdits.ts`). */
function NameField({ config, save }: { config: ResidentConfig; save: (patch: Partial<ResidentConfig>) => void }): JSX.Element {
  const { text, setText, release } = useHeldText(`resident-name-${config.id}`, 'residents', config.name, async (t) => {
    if (t.trim() !== '') await updateResident(config.id, { name: t.trim() })
  })
  const commit = (): void => {
    const next = text.trim()
    if (next === '' || next === config.name) { setText(config.name); return }
    release()
    save({ name: next })
  }
  return (
    <input
      className="search settings-short"
      data-testid={`resident-name-${config.id}`}
      aria-label="Name"
      maxLength={MAX_NAME}
      value={text}
      onChange={(e) => { setText(e.target.value) }}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
    />
  )
}

function HoursRow({ config, save }: { config: ResidentConfig; save: (patch: Partial<ResidentConfig>) => void }): JSX.Element {
  const { start, end } = config.schedule
  const hours = (key: 'start' | 'end', label: string, value: string): JSX.Element => (
    <TimeSelect
      label={label} value={value} testId={`resident-${key}-${config.id}`}
      onChange={(v) => { save({ schedule: { ...config.schedule, [key]: v } }) }}
    />
  )
  return (
    <SettingRow
      label="Hours"
      control={(
        <>
          {end <= start && <span className="settings-unit" data-testid={`resident-overnight-${config.id}`}>(overnight)</span>}
          {hours('start', 'From', start)}
          {hours('end', 'To', end)}
        </>
      )}
    />
  )
}

function DigestLine({ id, digest }: { id: string; digest: ResidentStatus['digest'] }): JSX.Element {
  const started = digest !== null && digest.total > 0 && digest.done > 0
  return (
    <div className="resident-digest" data-testid={`resident-digest-${id}`}>
      <span className="settings-help">
        {started ? `Digested ${digest.done} of ${digest.total} sessions` : 'Not started yet'}
      </span>
      {started && (
        <div className="resident-progress" role="progressbar" aria-valuemin={0} aria-valuemax={digest.total} aria-valuenow={digest.done}>
          <div className="resident-progress-fill" style={{ width: `${String(Math.min(100, (digest.done / digest.total) * 100))}%` }} />
        </div>
      )}
    </div>
  )
}

const REVEAL_MS = 1600

/** Scrolls the card into view and highlights it briefly when the badge's "Settings…" asked for it. */
function useReveal(id: string): { ref: React.RefObject<HTMLElement | null>; revealed: boolean } {
  const ref = useRef<HTMLElement | null>(null)
  const asked = useRevealedResidentCard() === id
  const [revealed, setRevealed] = useState(false)
  useEffect(() => {
    if (!asked) return
    clearRevealedResidentCard()
    ref.current?.scrollIntoView({ block: 'nearest' })
    setRevealed(true)
  }, [asked])
  useEffect(() => {
    if (!revealed) return
    const timer = window.setTimeout(() => { setRevealed(false) }, REVEAL_MS)
    return () => { window.clearTimeout(timer) }
  }, [revealed])
  return { ref, revealed }
}

function ResidentCard(
  { config, kind, status, onConfirm, onOpenSection }: {
    config: ResidentConfig; kind: ResidentKindInfo | undefined; status: ResidentStatus | undefined
    onConfirm: (c: Confirming) => void; onOpenSection: (id: string) => void
  },
): JSX.Element {
  const { ref, revealed } = useReveal(config.id)
  // Until the kinds arrive, a card is drawn as one that digests, as Regent (the only one before kinds) does.
  const digests = kind?.digests ?? true
  const [error, setError] = useState<string | null>(null)
  const save = (patch: Partial<ResidentConfig>): void => {
    setError(null)
    updateResident(config.id, patch).catch((e: unknown) => { setError(describeError(e).message) })
  }
  const { days } = config.schedule
  // The text depends on the clock; it is re-read when the schedule or the duty state changes.
  const [now, setNow] = useState(() => new Date())
  const onDuty = status?.onDuty
  useEffect(() => { setNow(new Date()) }, [config.schedule, onDuty])
  const model = (key: 'model' | 'digestModel', choices: [string, string][]): JSX.Element => (
    <select
      className="theme-model" data-testid={`resident-${key === 'model' ? 'model' : 'digest-model'}-${config.id}`}
      value={config[key]} onChange={(e) => { save({ [key]: e.target.value }) }}
    >
      <Options choices={choices} value={config[key]} />
    </select>
  )
  return (
    <section className="resident-card settings-groups" data-testid={`resident-card-${config.id}`} data-revealed={revealed} ref={ref}>
      <SettingGroup title={config.name}>
        <SettingRow
          label="Enabled"
          help={<span data-testid={`resident-duty-${config.id}`}>{dutyStatusText(config.schedule, now)}</span>}
          control={<Switch checked={config.enabled} label={`Enable ${config.name}`} onChange={(enabled) => { save({ enabled }) }} />}
        />
        <SettingRow label="Name" control={<NameField config={config} save={save} />} />
        <OptionFields config={config} fields={kind?.optionFields ?? []} save={save} />
        <SettingRow as="label" label="Chat model" control={model('model', RESIDENT_MODELS)} />
        {kind !== undefined && kind.cycleMinutes !== null && (
          <CycleRow config={config} defaultMinutes={kind.cycleMinutes} cycle={status?.cycle ?? null} save={save} onOpenSection={onOpenSection} />
        )}
        <SettingRow
          label="Permissions" help="What it may do without asking. Anything else asks in its chat."
          control={<PermissionModeSelect config={config} save={save} />}
        />
        <SettingRow
          label="Days"
          control={(
            <DayToggles
              days={days} testId={(day) => `resident-day-${config.id}-${String(day)}`}
              onChange={(next) => { save({ schedule: { ...config.schedule, days: next } }) }}
            />
          )}
        />
        <HoursRow config={config} save={save} />
        <SettingRow
          label="Chat"
          control={(
            <>
              <button className="btn small" data-testid={`resident-open-${config.id}`} onClick={() => { openResidentPopup(config.id) }}>Open chat</button>
              <button className="btn small" data-testid={`resident-clear-${config.id}`} onClick={() => { onConfirm({ kind: 'clear', id: config.id, name: config.name }) }}>Clear chat history</button>
              {(status?.quickActions ?? []).flatMap((a) => (a.confirm === null ? [] : [
                <button
                  key={a.id}
                  className="btn small settings-destructive"
                  data-testid={`resident-action-${config.id}-${a.id}`}
                  onClick={() => { onConfirm({ kind: 'action', id: config.id, name: config.name, actionId: a.id, label: a.label, question: a.confirm ?? '' }) }}
                >
                  {a.label}
                </button>,
              ]))}
            </>
          )}
        />
      </SettingGroup>
      {digests && (
        <SettingGroup title={`What ${config.name} remembers`} help="A digest is a short summary of each of your sessions, written in the background.">
          <DigestPausedLine config={config} paused={status?.digestPaused ?? null} onOpenSection={onOpenSection} />
          <SettingRow
            label="Digest" help={<DigestLine id={config.id} digest={status?.digest ?? null} />}
            control={<button className="btn small" data-testid={`resident-redigest-${config.id}`} onClick={() => { onConfirm({ kind: 'redigest', id: config.id, name: config.name }) }}>Re-digest everything</button>}
          />
          <SettingRow
            label="Digest lookback" help="Older sessions are not digested. Changing this applies on the next pass."
            control={<LookbackField config={config} save={save} />}
          />
          <SettingRow as="label" label="Digest model" control={model('digestModel', DIGEST_MODELS)} />
          <SettingRow
            as="label" label="Pause above usage" help="Background digesting pauses when your Claude usage is this high."
            control={(
              <select
                className="theme-model"
                data-testid={`resident-pause-${config.id}`}
                value={config.pauseAboveUsagePercent}
                onChange={(e) => { save({ pauseAboveUsagePercent: Number(e.target.value) }) }}
              >
                <Options choices={PAUSE_LEVELS} value={config.pauseAboveUsagePercent} />
              </select>
            )}
          />
        </SettingGroup>
      )}
      {error !== null && <span className="settings-help remote-pairing-error" role="alert">{error}</span>}
    </section>
  )
}

/**
 * Settings → Residents. Like Pets, each change is saved at once through `updateResident` rather
 * than on the dialog's Save. A list of cards: a kind with no instance offers an Add button, and
 * nothing here assumes there is only one resident.
 */
export function ResidentsSection({ onOpenSection }: { onOpenSection: (id: string) => void }): JSX.Element {
  const configs = useAppSettings().residents
  const statuses = useResidents()
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [error, setError] = useState<string | null>(null)
  const kinds = useResidentKinds()
  const readOthers = useAppSettings().readOtherAccounts
  const severalAccounts = hasSeveralAccounts(useAccounts())
  const addable = kinds.filter((k) => !configs.some((c) => c.kind === k.id))

  const confirmed = (): void => {
    if (confirming === null) return
    const run = confirming.kind === 'action' ? runConfirmedAction(confirming.id, confirming.actionId)
      : confirming.kind === 'clear' ? clearResident(confirming.id) : redigestResident(confirming.id)
    setConfirming(null)
    setError(null)
    Promise.resolve(run).catch((e: unknown) => { setError(describeError(e).message) })
  }

  return (
    <div className="settings-groups" data-testid="residents-section">
      {(addable.length > 0 || severalAccounts) && (
        <SettingGroup>
          {addable.map((k) => (
            <SettingRow
              key={k.id} label={k.defaultName} help={k.blurb}
              control={(
                <button
                  className="btn"
                  data-testid={`resident-add-${k.id}`}
                  onClick={() => { setError(null); addResident(k.id).catch((e: unknown) => { setError(describeError(e).message) }) }}
                >
                  Add {k.defaultName}
                </button>
              )}
            />
          ))}
          {severalAccounts && (
            <SettingRow
              testId="resident-read-other-accounts"
              label="Let residents read sessions from your other Claude accounts"
              help="Off: a resident sees only sessions of the account it runs under. On: residents can search and read sessions you ran under any account, and send their text to Claude under the resident&apos;s account."
              control={(
                <Switch
                  checked={readOthers}
                  label="Let residents read sessions from your other Claude accounts"
                  onChange={(readOtherAccounts) => { saveInstantSetting({ readOtherAccounts }).catch((e: unknown) => { setError(describeError(e).message) }) }}
                />
              )}
            />
          )}
        </SettingGroup>
      )}
      {configs.map((c) => (
        <ResidentCard key={c.id} config={c} kind={kinds.find((k) => k.id === c.kind)} status={statuses.find((s) => s.id === c.id)} onConfirm={setConfirming} onOpenSection={onOpenSection} />
      ))}
      {error !== null && <span className="settings-help remote-pairing-error" role="alert">{error}</span>}
      {confirming !== null && <ConfirmDialog confirming={confirming} onCancel={() => { setConfirming(null) }} onOk={confirmed} />}
    </div>
  )
}
