import { type JSX, useState } from 'react'
import { isPrivacyFeature, type PrivacyDisclosure } from '@shared/domain/privacy'
import { grantPrivacyAndWait, usePrivacy } from '../../../../state/privacyStore'
import { saveProactive } from '../../../../state/proactiveCommands'
import { describeError } from '../../../../ui/errors'
import { ErrorBoundary } from '../../../../ui/ErrorBoundary'
import { Modal } from '../../../../ui/Modal'
import { focusAskedFor } from '../../../../ui/focusUnlessTyping'
import { CheckboxSetting } from '../../fields/CheckboxSetting'

/**
 * Turning proactive mode on: one box per kind of processing, each saying who receives what and when.
 * Nothing is ticked unless already allowed. Continue allows the ticked ones and, once every grant
 * has gone through, switches the mode on; a kind left unticked stays held by privacy mode. Cancel
 * changes nothing. With no disclosure to show the mode cannot be turned on at all.
 */
export function ProactiveConsentDialog({ features, onDone }: { features: readonly string[]; onDone: () => void }): JSX.Element {
  const status = usePrivacy()
  const consents: Record<string, unknown> = status.consents
  const disclosures: Record<string, PrivacyDisclosure | undefined> = status.disclosures
  const shown = features.filter((f) => disclosures[f] !== undefined)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(features.filter((f) => consents[f] !== undefined)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = (f: string, on: boolean): void => {
    setTicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(f)
      else next.delete(f)
      return next
    })
  }
  const proceed = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const grants = shown.filter((f) => ticked.has(f) && consents[f] === undefined).map((f) => (isPrivacyFeature(f) ? grantPrivacyAndWait(f) : Promise.reject(new Error(`${disclosures[f]?.label ?? f} cannot be allowed in this version of Apiary.`))))
      await Promise.all(grants)
    } catch (thrown) {
      setError(describeError(thrown).message)
      setBusy(false)
      return
    }
    saveProactive({ enabled: true })
    onDone()
  }
  const unavailable = shown.length < features.length
  return (
    <ErrorBoundary label="This dialog">
      <Modal testId="proactive-consent-dialog" titleId="proactive-consent-title" onClose={onDone}>
        <h2 id="proactive-consent-title">Turn on proactive Regent?</h2>
        {unavailable ? (
          <p className="settings-help" data-testid="proactive-consent-unavailable">
            Proactive mode cannot be turned on yet: what it would send, and to whom, is not described in this version of Apiary.
          </p>
        ) : (
          <p>Tick what Regent may do on its own. Anything left unticked stays off while privacy mode is on.</p>
        )}
        <div className="proactive-consents">
          {shown.map((f) => {
            const d = disclosures[f]
            if (d === undefined) return null
            return (
              <CheckboxSetting
                key={f}
                testId={`proactive-consent-${f}`}
                label={d.label}
                checked={ticked.has(f)}
                onChange={(on) => { toggle(f, on) }}
                help={(
                  <>
                    <span>Recipient: {d.recipient}</span>
                    <span>Sends: {d.sends}</span>
                    <span>When: {d.when}</span>
                  </>
                )}
              />
            )
          })}
        </div>
        {error !== null && <span className="settings-help remote-pairing-error" role="alert">{error}</span>}
        <div className="modal-actions">
          <button className="btn" data-testid="proactive-consent-cancel" ref={focusAskedFor} onClick={onDone}>Cancel</button>
          <button
            className="btn primary" data-testid="proactive-consent-continue" disabled={unavailable || busy}
            onClick={() => { void proceed() }}
          >
            Continue
          </button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}
