import { type JSX, useEffect, useState } from 'react'
import { CHAT_PERMISSION_MODES, CHAT_PERMISSION_MODE_LABELS } from '@shared/domain/chat'
import {
  CYCLE_ACTION_ID, CYCLE_MINUTES, type DigestLookback, type ResidentConfig, type ResidentCycle, type ResidentOptionField,
} from '@shared/domain/residents'
import { ASSISTANT_PROVIDER, type UsageGap } from '@shared/domain/provider'
import { agentPlace, PROVIDERS, updateCommand } from '@shared/providers'
import { clockText, dayClock } from '@shared/residentSchedule'
import { runQuickAction } from '../../../state/residentChat'
import { pickResidentFolder, setResidentFolderFromBrowse, updateResident } from '../../../state/residentSettings'
import { useHeldText } from '../openEdits'
import { remoteHost } from '../../../state/windowParams'
import { ChooseFolderDialog } from '../../folderBrowser'
import { useAppSettings } from '../../../state/settingsStore'
import { BusyGlyph } from '../../../ui/BusyGlyph'
import { describeError } from '../../../ui/errors'
import { SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'

type Save = (patch: Partial<ResidentConfig>) => void

const MAX_AMOUNT = 999
const UNITS: DigestLookback['unit'][] = ['days', 'weeks', 'months']
const LOOKBACK_PRESETS: [string, string, DigestLookback | null][] = [
  ['1w', '1 week', { amount: 1, unit: 'weeks' }],
  ['2w', '2 weeks', { amount: 2, unit: 'weeks' }],
  ['1m', '1 month', { amount: 1, unit: 'months' }],
  ['3m', '3 months', { amount: 3, unit: 'months' }],
  ['6m', '6 months', { amount: 6, unit: 'months' }],
  ['1y', '1 year', { amount: 12, unit: 'months' }],
  ['all', 'All history', null],
]
const CUSTOM = 'custom'

function presetOf(value: DigestLookback | null): string {
  const match = LOOKBACK_PRESETS.find(([, , p]) => (p === null ? value === null : value !== null && p.amount === value.amount && p.unit === value.unit))
  return match?.[0] ?? CUSTOM
}

/** The preset options, plus the stored value as its own option when it is not one of them. */
export function Options<T extends string | number>({ choices, value }: { choices: [T, string][]; value: T }): JSX.Element {
  return (
    <>
      {choices.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      {!choices.some(([v]) => v === value) && <option value={value}>{String(value)}</option>}
    </>
  )
}

/** What its claude may do without asking, as chat mode offers. */
export function PermissionModeSelect({ config, save }: { config: ResidentConfig; save: Save }): JSX.Element {
  return (
    <select
      className="theme-model"
      data-testid={`resident-permission-mode-${config.id}`}
      aria-label="Permissions"
      value={config.permissionMode}
      onChange={(e) => {
        const mode = CHAT_PERMISSION_MODES.find((m) => m === e.target.value)
        if (mode !== undefined) save({ permissionMode: mode })
      }}
    >
      {CHAT_PERMISSION_MODES.map((m) => <option key={m} value={m}>{CHAT_PERMISSION_MODE_LABELS[m]}</option>)}
    </select>
  )
}

/**
 * How often a kind with a cycle runs it (5 to 60 minutes; the kind's own interval until chosen),
 * when the next one is, and Check now, which runs one through the quick-action path.
 */
export function CycleRow({ config, defaultMinutes, cycle, save, onOpenSection }: {
  config: ResidentConfig
  defaultMinutes: number
  cycle: ResidentCycle | null
  save: Save
  onOpenSection: (id: string) => void
}): JSX.Element {
  // Read when the next time changes, not on every render.
  const nextAt = cycle?.nextAt ?? null
  const { busyAnimation, busyAnimationColor } = useAppSettings()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { setNow(new Date()) }, [nextAt])
  let next: string | null = null
  if (nextAt !== null) {
    const at = new Date(nextAt)
    const when = clockText(at, now)
    next = when === dayClock(at) ? `Next check ${when}` : `Next check at ${when}`
  }
  const running = cycle?.running === true
  const state = running ? 'Checking now' : next
  return (
    <SettingRow
      label="Check every"
      help={(
        <>
          Apiary runs a check this often during its hours.
          {state !== null && <>{' '}<span data-testid={`resident-next-check-${config.id}`}>{state}</span></>}
        </>
      )}
      control={(
        <>
          <button className="btn small resident-check-now" data-testid={`resident-check-now-${config.id}`} disabled={!config.enabled} onClick={() => { runQuickAction(config.id, CYCLE_ACTION_ID) }}>
            {running && <BusyGlyph animation={busyAnimation} color={busyAnimationColor} />}
            {running ? 'Checking…' : 'Check now'}
          </button>
          <select
            className="theme-model"
            data-testid={`resident-cycle-${config.id}`}
            aria-label="Check every"
            value={config.cycleEveryMinutes ?? defaultMinutes}
            onChange={(e) => {
              const minutes = CYCLE_MINUTES.find((m) => String(m) === e.target.value)
              if (minutes !== undefined) save({ cycleEveryMinutes: minutes })
            }}
          >
            {CYCLE_MINUTES.map((m) => <option key={m} value={m}>{`${String(m)} minutes`}</option>)}
          </select>
        </>
      )}
    >
      {cycle?.paused === 'consent' && (
        <span className="settings-inline" data-testid={`resident-cycle-paused-${config.id}`}>
          <span className="settings-needs-you">Paused: needs your OK in Settings → Privacy</span>
          <button className="btn small" onClick={() => { onOpenSection('privacy') }}>Open Privacy</button>
        </span>
      )}
    </SettingRow>
  )
}

/** The digest waits for the person's OK: say so, with the way to give it. */
export function DigestPausedLine({ config, paused, onOpenSection }: {
  config: ResidentConfig
  paused: 'consent' | 'usage' | null
  onOpenSection: (id: string) => void
}): JSX.Element | null {
  if (paused !== 'consent') return null
  return (
    <SettingRow
      testId={`resident-digest-paused-${config.id}`}
      label={<span className="settings-needs-you">Digest paused: needs your OK</span>}
      control={<button className="btn small" data-testid={`resident-digest-paused-open-${config.id}`} onClick={() => { onOpenSection('privacy') }}>Open Privacy</button>}
    />
  )
}

const PAUSE_LEVELS: [number, string][] = [
  [0, 'Never'], [50, '50% of the 5-hour limit'], [60, '60% of the 5-hour limit'], [70, '70% of the 5-hour limit'],
  [80, '80% of the 5-hour limit'], [90, '90% of the 5-hour limit'],
]

/** Why it cannot pause now, and what puts that right. */
function gapText(gap: UsageGap): string {
  const { label, product } = PROVIDERS[ASSISTANT_PROVIDER].text
  const place = agentPlace(ASSISTANT_PROVIDER)
  const [why, until] = {
    'meter-off': [`The ${label} usage meter is off`, `you turn it on in ${place}`],
    held: [`Privacy mode holds the ${label} usage meter`, 'you allow it in Settings → Privacy'],
    'not-found': [`${product} was not found`, `you set its path in ${place}`],
    'too-old': [`${product} is too old to report usage`, `you run ${updateCommand(ASSISTANT_PROVIDER)} in a terminal`],
    'signed-out': [`The default ${label} account is not signed in`, `you log in from ${place}`],
    'not-reported': [`${product} gave no usage when asked`, 'it does; Refresh in the status bar asks again'],
  }[gap]
  return `${why}, so this never pauses until ${until}.`
}

/** The usage at which its background work waits. */
export function PauseRow({ config, gap, save }: { config: ResidentConfig; gap: UsageGap | null; save: Save }): JSX.Element {
  const said = config.pauseAboveUsagePercent > 0 ? gap : null
  return (
    <SettingRow
      as="label" label="Pause above usage"
      help={(
        <>
          Background digesting pauses when your {PROVIDERS[ASSISTANT_PROVIDER].text.label} usage is this high.
          {said !== null && <> <span className="settings-needs-you" data-testid={`resident-usage-gap-${config.id}`}>{gapText(said)}</span></>}
        </>
      )}
      control={(
        <select
          className="theme-model" data-testid={`resident-pause-${config.id}`}
          value={config.pauseAboveUsagePercent} onChange={(e) => { save({ pauseAboveUsagePercent: Number(e.target.value) }) }}
        >
          <Options choices={PAUSE_LEVELS} value={config.pauseAboveUsagePercent} />
        </select>
      )}
    />
  )
}

/** How far back the digest reaches: a preset, or Custom with an amount (1–999) and a unit. */
export function LookbackField({ config, save }: { config: ResidentConfig; save: Save }): JSX.Element {
  const stored = config.digestLookback
  const [custom, setCustom] = useState(() => presetOf(stored) === CUSTOM)
  const current = stored ?? { amount: 1, unit: 'months' }
  const parsed = (text: string): number | null => {
    const n = Math.round(Number(text))
    return text === '' || !Number.isFinite(n) || n < 1 ? null : Math.min(MAX_AMOUNT, n)
  }
  const { text: amount, setText: setAmount, release } = useHeldText(`resident-lookback-${config.id}`, 'residents', String(current.amount), async (t) => {
    const n = parsed(t)
    if (n !== null) await updateResident(config.id, { digestLookback: { amount: n, unit: current.unit } })
  })
  const commitAmount = (): void => {
    const next = parsed(amount)
    release()
    if (next !== null && (stored === null || next !== stored.amount)) save({ digestLookback: { amount: next, unit: current.unit } })
  }
  return (
    <div className="settings-inline">
      <select
        className="theme-model"
        data-testid={`resident-lookback-${config.id}`}
        aria-label="Digest lookback"
        value={custom ? CUSTOM : presetOf(stored)}
        onChange={(e) => {
          if (e.target.value === CUSTOM) { setCustom(true); return }
          const preset = LOOKBACK_PRESETS.find(([key]) => key === e.target.value)
          if (preset === undefined) return
          setCustom(false)
          save({ digestLookback: preset[2] })
        }}
      >
        {LOOKBACK_PRESETS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        <option value={CUSTOM}>Custom…</option>
      </select>
      {custom && (
        <>
          <input
            className="search settings-number"
            data-testid={`resident-lookback-amount-${config.id}`}
            aria-label="Amount"
            inputMode="numeric"
            value={amount}
            onChange={(e) => { setAmount(e.target.value.replace(/\D/g, '')) }}
            onBlur={commitAmount}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
          />
          <select
            className="theme-model"
            data-testid={`resident-lookback-unit-${config.id}`}
            aria-label="Unit"
            value={current.unit}
            onChange={(e) => {
              const unit = UNITS.find((u) => u === e.target.value)
              if (unit !== undefined) save({ digestLookback: { amount: current.amount, unit } })
            }}
          >
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </>
      )}
    </div>
  )
}

/** A text option, saved on blur or Enter. */
function TextOption({ config, field, save }: { config: ResidentConfig; field: ResidentOptionField; save: Save }): JSX.Element {
  const saved = config.options[field.key] ?? ''
  const options = { ...config.options }
  const { text, setText, release } = useHeldText(`resident-option-${config.id}-${field.key}`, 'residents', saved, async (t) => {
    await updateResident(config.id, { options: { ...options, [field.key]: t.trim() } })
  })
  return (
    <input
      className="search settings-short"
      data-testid={`resident-option-${config.id}-${field.key}`}
      aria-label={field.label}
      value={text}
      onChange={(e) => { setText(e.target.value) }}
      onBlur={() => { const next = text.trim(); release(); if (next !== saved) save({ options: { ...config.options, [field.key]: next } }) }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
    />
  )
}

/**
 * A folder option: the chosen path, read only, and Choose…, which asks main's folder dialog.
 * In a remote window the native dialog would open on the work machine's screen, so Choose… opens the in-app browser of that machine.
 */
function FolderOption({ config, field }: { config: ResidentConfig; field: ResidentOptionField }): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const host = remoteHost()
  const path = config.options[field.key] ?? ''
  return (
    <>
      <div className="resident-folder">
        <span className="resident-folder-path" data-testid={`resident-option-${config.id}-${field.key}`} title={path}>
          <bdi>{path === '' ? 'None chosen' : path}</bdi>
        </span>
        <button
          type="button"
          className="btn small"
          data-testid={`resident-option-choose-${config.id}-${field.key}`}
          onClick={() => {
            setError(null)
            if (host !== null) { setBrowsing(true); return }
            pickResidentFolder(config.id, field.key).catch((e: unknown) => { setError(describeError(e).message) })
          }}
        >
          Choose…
        </button>
      </div>
      {error !== null && <span className="settings-help remote-pairing-error" role="alert">{error}</span>}
      {browsing && host !== null && (
        <ChooseFolderDialog
          host={host}
          choose={(browseId) => setResidentFolderFromBrowse(config.id, field.key, browseId).then(() => { setBrowsing(false) })}
          onClose={() => { setBrowsing(false) }}
        />
      )}
    </>
  )
}

/** A toggle option, saved as `'on'` or `''` as it changes; its label and help sit beside the box. */
function ToggleOption({ config, field, save }: { config: ResidentConfig; field: ResidentOptionField; save: Save }): JSX.Element {
  return (
    <CheckboxSetting
      testId={`resident-option-${config.id}-${field.key}`} label={field.label} help={field.help === '' ? null : field.help}
      checked={config.options[field.key] === 'on'}
      onChange={(on) => { save({ options: { ...config.options, [field.key]: on ? 'on' : '' } }) }}
    />
  )
}

/** A choice option, saved as the chosen value as it changes. */
function ChoiceOption({ config, field, save }: { config: ResidentConfig; field: ResidentOptionField; save: Save }): JSX.Element {
  const choices = field.choices ?? []
  const stored = config.options[field.key] ?? ''
  return (
    <select
      className="theme-model"
      data-testid={`resident-option-${config.id}-${field.key}`}
      aria-label={field.label}
      value={choices.some((c) => c.value === stored) ? stored : (choices[0]?.value ?? '')}
      onChange={(e) => { save({ options: { ...config.options, [field.key]: e.target.value } }) }}
    >
      {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
    </select>
  )
}

/** The input for a text, folder or choice option. */
function OptionInput({ config, field, save }: { config: ResidentConfig; field: ResidentOptionField; save: Save }): JSX.Element {
  if (field.input === 'folder') return <FolderOption config={config} field={field} />
  if (field.input === 'choice') return <ChoiceOption config={config} field={field} save={save} />
  return <TextOption config={config} field={field} save={save} />
}

/** The kind's own settings, drawn from its `optionFields`. */
export function OptionFields({ config, fields, save }: { config: ResidentConfig; fields: readonly ResidentOptionField[]; save: Save }): JSX.Element {
  return (
    <>
      {fields.map((f) => f.input === 'toggle' ? <ToggleOption key={f.key} config={config} field={f} save={save} /> : (
        <SettingRow
          key={f.key} help={f.help === '' ? null : f.help}
          label={(
            <>
              {f.label}
              {f.required && (config.options[f.key] ?? '') === '' && <span className="resident-required" data-testid={`resident-required-${config.id}-${f.key}`}> Required</span>}
            </>
          )}
          control={<OptionInput config={config} field={f} save={save} />}
        />
      ))}
    </>
  )
}
