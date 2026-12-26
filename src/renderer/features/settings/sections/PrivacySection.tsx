import { type JSX, useState } from 'react'
import type { AppSettingsPayload } from '@shared/api'
import { HELPERS_READ_CONSENT, PRIVACY_FEATURES, PRIVACY_DISCLOSURES, type PrivacyFeature, type PrivacyStatus } from '@shared/domain/privacy'
import { errorMessage } from '@shared/errors'
import { formatDay } from '@shared/time'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { Switch } from '../../../ui/Switch'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { NumberRow } from '../fields/NumberSetting'
import { saveInstantSetting } from '../../../state/settingsStore'
import { exportPrivacyData, grantPrivacy, revokePrivacy, setStrictMode, usePrivacy } from '../../../state/privacyStore'
import { useProviderInUse } from '../providerPresence'
import { Modal } from '../../../ui/Modal'
import { PrivacyConsentDialog } from './PrivacyConsentDialog'
import { labelOf, PurgeDialog } from './PurgeDialog'

type Dialog =
  | { kind: 'all' }
  | { kind: 'one'; feature: PrivacyFeature }
  | { kind: 'withdraw'; feature: PrivacyFeature }
  | { kind: 'purge' }
  | null

function stateLine(status: PrivacyStatus, feature: PrivacyFeature): string {
  if (!status.strict) return 'Allowed (privacy mode is off)'
  const consent = status.consents[feature]
  if (consent === undefined) return 'Not allowed'
  return consent.source === 'migrated' ? 'Allowed — you had this on before privacy mode' : `Allowed on ${formatDay(consent.grantedAt)}`
}

/** What the withdraw box offers to delete, for a feature whose data is not just "what it produced". */
const PROACTIVE_DATA_LABEL = 'Also delete proactive mode’s offers, goals, activity and learned rules'
const POSTS_STAYED_UP = 'Some of Regent’s Slack posts could not be deleted. You can remove them in Slack.'
const ALSO_DELETE: Partial<Record<PrivacyFeature, string>> = {
  proactiveRegent: PROACTIVE_DATA_LABEL,
  learningFromActions: PROACTIVE_DATA_LABEL,
  proactiveSlack: 'Also delete Regent’s Slack posts from the last 7 days',
}

function WithdrawDialog({ feature, onCancel }: { feature: PrivacyFeature; onCancel: () => void }): JSX.Element {
  const [purge, setPurge] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string[] | null>(null)
  const withdraw = (): void => {
    setBusy(true)
    revokePrivacy(feature, purge).then((result) => {
      const failed = result?.failed ?? []
      if (failed.length === 0) { onCancel(); return }
      const notErased = failed.filter((f) => f.item !== 'slackPosts').map((f) => `Not erased: ${labelOf(f.item)}: ${f.reason}`)
      setFailure([...notErased, ...(failed.some((f) => f.item === 'slackPosts') ? [POSTS_STAYED_UP] : [])])
    }).catch((e: unknown) => { setFailure([errorMessage(e)]) }).finally(() => { setBusy(false) })
  }
  return (
    <ErrorBoundary label="This dialog">
      <Modal testId="privacy-withdraw-dialog" titleId="privacy-withdraw-title" onClose={onCancel}>
        <h2 id="privacy-withdraw-title">Withdraw {PRIVACY_DISCLOSURES[feature].label}?</h2>
        <p>Apiary stops sending this until you allow it again.</p>
        <label className="privacy-check">
          <input type="checkbox" data-testid="privacy-withdraw-purge" checked={purge} onChange={(e) => { setPurge(e.target.checked) }} />
          <span>{ALSO_DELETE[feature] ?? 'Also delete what it produced'}</span>
        </label>
        {failure !== null && (
          <div className="settings-help privacy-error" role="alert" data-testid="privacy-withdraw-failure">
            {failure.map((line) => <p key={line}>{line}</p>)}
          </div>
        )}
        <div className="modal-actions">
          <button className="btn" data-testid="privacy-withdraw-cancel" ref={focusAskedFor} onClick={onCancel}>{failure === null ? 'Cancel' : 'Close'}</button>
          {failure === null && (
            <button className="btn danger" data-testid="privacy-withdraw-confirm" disabled={busy} onClick={withdraw}>Withdraw</button>
          )}
        </div>
      </Modal>
    </ErrorBoundary>
  )
}

/** Whether a row's data may leave, beside the button that changes it. */
function State({ on, children }: { on: boolean; children: string }): JSX.Element {
  return <span className="privacy-state" data-on={on}>{children}</span>
}

/** "Goes to Anthropic, in the background …"; a recipient that is nobody reads on as a sentence too. */
const goesTo = (recipient: string, when: string): string => `Goes to ${recipient.replace(/^Nobody/, 'nobody')}, ${when}.`

/**
 * Settings → Privacy. Like Slack it saves at once through main (`privacyStore`), not through the
 * dialog's draft. `onOpenSection` jumps to the section a row's setting lives in.
 */
export function PrivacySection(
  { draft, machineHost, onOpenSection }: {
    draft: AppSettingsPayload
    machineHost: string | null
    onOpenSection: (id: string) => void
  },
): JSX.Element {
  const status = usePrivacy()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [exported, setExported] = useState<string | null>(null)
  const close = (): void => { setDialog(null) }
  // A consent about a provider that is off and has no sessions has nothing to be about; one already
  // given stays listed, so it can be withdrawn.
  const antigravity = useProviderInUse('antigravity')
  const features = PRIVACY_FEATURES.filter((f) => f !== HELPERS_READ_CONSENT.antigravity || antigravity || status.consents[f] !== undefined)
  const notAllowed = features.filter((f) => status.consents[f] === undefined)
  const usage = status.usageConsent === 'allowed' ? 'Allowed' : status.usageConsent === 'denied' ? 'Not allowed' : 'Not asked yet'

  return (
    <ErrorBoundary compact label="Privacy settings">
      <div className="settings-groups" data-testid="privacy-section">
        {machineHost !== null && (
          <p className="settings-help settings-note" data-testid="privacy-machine-hint">These are {machineHost}&apos;s privacy settings.</p>
        )}
        <SettingGroup>
          <SettingRow
            label="Privacy mode (recommended)" help="Nothing leaves this computer in the background until you allow it below."
            control={(
              <Switch
                checked={status.strict} label="Privacy mode (recommended)" testId="privacy-strict"
                onChange={(on) => { if (on) setStrictMode(true); else setDialog({ kind: 'all' }) }}
              />
            )}
          />
        </SettingGroup>

        <SettingGroup title="What leaves this machine" testId="privacy-recipients">
          {features.map((f) => {
            const d = status.disclosures[f]
            const allowed = status.consents[f] !== undefined
            return (
              <SettingRow
                key={f} testId={`privacy-row-${f}`} label={d.label}
                help={<><span className="settings-line">Sends {d.sends}.</span><span className="settings-line">{goesTo(d.recipient, d.when)}</span></>}
                control={<><State on={!status.strict || allowed}>{stateLine(status, f)}</State>{status.strict && (allowed
                  ? <button className="btn small quiet" data-testid={`privacy-withdraw-${f}`} onClick={() => { setDialog({ kind: 'withdraw', feature: f }) }}>Withdraw</button>
                  : <button className="btn small" data-testid={`privacy-allow-${f}`} onClick={() => { setDialog({ kind: 'one', feature: f }) }}>Allow…</button>)}</>}
              />
            )
          })}
          <SettingRow
            testId="privacy-row-usage" label="Claude usage meter"
            help="Reads Claude Code's sign-in to ask Anthropic for your usage limits."
            control={<><State on={status.usageConsent === 'allowed'}>{usage}</State><button className="btn quiet small" data-testid="privacy-open-plugins" onClick={() => { onOpenSection('plugins') }}>Plugins</button></>}
          />
          <SettingRow
            testId="privacy-row-updates" label="Update checks"
            help={`GitHub sees your IP address and Apiary version every ${String(draft.updateCheckIntervalHours)} hours.`}
            control={<><State on={draft.updateAutomaticChecks}>{draft.updateAutomaticChecks ? 'On' : 'Off'}</State><button className="btn quiet small" data-testid="privacy-open-updates" onClick={() => { onOpenSection('updates') }}>Updates</button></>}
          />
          <SettingRow testId="privacy-row-sessions" label="Your own Claude sessions" help="Sent to Anthropic when you send a message." />
        </SettingGroup>

        <SettingGroup title="Your data">
          <NumberRow
            testId="privacy-retention" label="Keep Apiary's own data for" unit="days" min={1} max={3650}
            help="Digests, pasted images, scheduled-message logs, resident chats. Your Claude Code transcripts in ~/.claude follow Claude Code's own setting."
            value={status.retentionDays}
            onChange={(dataRetentionDays) => { void saveInstantSetting({ dataRetentionDays }) }}
          />
          <SettingRow
            label="Export my Apiary data"
            help={exported === null ? 'Saves a copy of it to a folder.' : <span data-testid="privacy-export-path">Written to {exported}</span>}
            control={(
              <button
                className="btn" data-testid="privacy-export" aria-label="Export my Apiary data…"
                onClick={() => { void exportPrivacyData().then(setExported) }}
              >
                Export…
              </button>
            )}
          />
          <SettingRow
            label="Purge Apiary indexes, digests and logs" help="You choose what goes, and confirm it."
            control={(
              <button
                className="btn settings-destructive" data-testid="privacy-purge" aria-label="Purge Apiary indexes, digests and logs…"
                onClick={() => { setDialog({ kind: 'purge' }) }}
              >
                Purge…
              </button>
            )}
          />
        </SettingGroup>

        {dialog?.kind === 'all' && (
          <PrivacyConsentDialog mode="all" features={notAllowed} onCancel={close} onConfirm={() => { setStrictMode(false); close() }} />
        )}
        {dialog?.kind === 'one' && (
          <PrivacyConsentDialog mode="one" features={[dialog.feature]} onCancel={close} onConfirm={() => { grantPrivacy(dialog.feature); close() }} />
        )}
        {dialog?.kind === 'withdraw' && <WithdrawDialog feature={dialog.feature} onCancel={close} />}
        {dialog?.kind === 'purge' && <PurgeDialog onClose={close} />}
      </div>
    </ErrorBoundary>
  )
}
