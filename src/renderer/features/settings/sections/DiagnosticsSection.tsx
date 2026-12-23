import { type JSX, useEffect, useState } from 'react'
import type { AppSettingsPayload, LogStatusPayload } from '@shared/api'
import type { HeapSnapshots } from '@shared/domain/log'
import { SETTINGS } from '@shared/settings/schema'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { clampInt } from '../fields/NumberSetting'
import { copyText } from '../../../state/clipboard'
import { readLogStatus } from '../../../state/log'
import { usePrivacy } from '../../../state/privacyStore'
import { clearLogs, revealLogFolder, requestHeapSnapshots } from '../../../state/diagnostics'
import { logBackgroundFailure } from '../../../ui/fireAndForget'

/** Log sizes, in the units a person would say them in. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} bytes`
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function HeapSnapshotRow(): JSX.Element {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<HeapSnapshots | null>(null)
  return (
    <SettingGroup title="Memory">
      <SettingRow
        label="Heap snapshot"
        help={(
          <>
            When Apiary holds far more memory than it should, save what its main process and background
            threads hold and send the files on. They contain whatever was in memory, conversation text
            included, so look before you send them. Each save replaces the last.
            {saved !== null && (
              <span className="settings-line" data-testid="heap-snapshot-saved">
                Saved {saved.files.length} file{saved.files.length === 1 ? '' : 's'} to <code>{saved.dir}</code>.
              </span>
            )}
          </>
        )}
        control={(
          <button
            className="btn"
            data-testid="heap-snapshot-save"
            disabled={saving}
            onClick={() => {
              setSaving(true)
              void requestHeapSnapshots().then((result) => { if (result !== null) setSaved(result) }).finally(() => { setSaving(false) })
            }}
          >
            {saving ? 'Saving…' : 'Save heap snapshot'}
          </button>
        )}
      />
    </SettingGroup>
  )
}

/**
 * `logStatus` is owned here rather than by the dialog shell: the original code re-read it every
 * time this section became active (`[section, draft?.diagnosticsEnabled]`), which is exactly what
 * mounting/unmounting this component already does, so moving the effect here changes nothing.
 */
export function DiagnosticsSection(
  { draft, patch }: { draft: AppSettingsPayload; patch: (fields: Partial<AppSettingsPayload>) => void },
): JSX.Element {
  const [logStatus, setLogStatus] = useState<LogStatusPayload | null>(null)
  const privacy = usePrivacy()

  // Re-read whenever the switch is flipped: the folder does not exist until logging is on, so
  // "where the logs are" changes with the checkbox.
  useEffect(() => {
    readLogStatus().then(setLogStatus).catch((e: unknown) => {
      // The folder not being readable reads as "not written yet"; the cause is in the log.
      setLogStatus(null)
      logBackgroundFailure(e, 'app')
    })
  }, [draft.diagnosticsEnabled])

  return (
    <>
      <SettingGroup title="Log">
        <CheckboxSetting
          testId="setting-diagnostics-enabled"
          checked={draft.diagnosticsEnabled}
          onChange={(checked) => { patch({ diagnosticsEnabled: checked }) }}
          label="Write a diagnostic log"
          help="Off means nothing is written at all: no folder, no file. Switch it on when something is going wrong, make it happen again, then send the folder below on."
          dependent={draft.diagnosticsEnabled && <LogLimits draft={draft} patch={patch} />}
        />
        <LogFolder status={logStatus} onStatus={setLogStatus} />
        <SettingRow
          label="What the log holds"
          help={(
            <span data-testid="diagnostics-privacy">
              The log says what Apiary did: which terminals it started, which git commands ran and how they ended,
              what the updater tried, which settings are on. It never holds your conversations: no prompts, replies or
              transcript text. Your home folder is written as <code>~</code>, and anything shaped like a token or password
              is removed first.
            </span>
          )}
        >
          {privacy.strict && <span className="settings-help" data-testid="diagnostics-strict-hint">Privacy mode keeps logs at most 7 days.</span>}
        </SettingRow>
      </SettingGroup>
      <HeapSnapshotRow />
    </>
  )
}

function LogLimits({ draft, patch }: { draft: AppSettingsPayload; patch: (fields: Partial<AppSettingsPayload>) => void }): JSX.Element {
  return (
    <div className="settings-field">
      <label className="settings-inline">
        <span>Keep logs for</span>
        <input
          className="search settings-number"
          type="number"
          min={SETTINGS.logRetentionDays.range.min}
          max={SETTINGS.logRetentionDays.range.max}
          data-testid="setting-log-retention-days"
          value={draft.logRetentionDays}
          onChange={(e) => {
            patch({ logRetentionDays: clampInt(e.target.value, SETTINGS.logRetentionDays.range.min, SETTINGS.logRetentionDays.range.max) })
          }}
        />
        <span>days, using at most</span>
        <input
          className="search settings-number"
          type="number"
          min={SETTINGS.logMaxSizeMb.range.min}
          max={SETTINGS.logMaxSizeMb.range.max}
          data-testid="setting-log-max-size"
          value={draft.logMaxSizeMb}
          onChange={(e) => {
            patch({ logMaxSizeMb: clampInt(e.target.value, SETTINGS.logMaxSizeMb.range.min, SETTINGS.logMaxSizeMb.range.max) })
          }}
        />
        <span>MB</span>
      </label>
      <span className="settings-help">Whichever comes first; the oldest files go until the logs fit.</span>
    </div>
  )
}

function LogFolder({ status, onStatus }: { status: LogStatusPayload | null; onStatus: (status: LogStatusPayload) => void }): JSX.Element {
  return (
    <SettingRow
      label="Where the logs are"
      help={(
        <span data-testid="log-folder-size">
          {status === null
            ? 'The folder is made when the log is switched on.'
            : status.files === 0
              ? 'No log files yet.'
              : `${String(status.files)} file${status.files === 1 ? '' : 's'}, ${formatBytes(status.bytes)}.`}
        </span>
      )}
    >
      <code className="settings-path" data-testid="log-folder-path">{status === null ? 'Not written yet' : status.dir}</code>
      <div className="settings-inline">
        <button className="btn" data-testid="log-open-folder" onClick={() => { revealLogFolder() }}>Open log folder</button>
        <button className="btn" data-testid="log-copy-path" onClick={() => { void copyText(status?.dir ?? '') }}>Copy path</button>
        <button
          className="btn settings-destructive"
          data-testid="log-clear"
          disabled={status === null || status.files === 0}
          onClick={() => { void clearLogs().then((next) => { if (next !== null) onStatus(next) }) }}
        >
          Delete logs
        </button>
      </div>
    </SettingRow>
  )
}
