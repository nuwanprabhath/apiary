import { type JSX, useState } from 'react'
import { isPrivacyFeature, type PrivacyDisclosure } from '@shared/domain/privacy'
import { grantPrivacy, usePrivacy } from '../../../../state/privacyStore'
import { saveProactive } from '../../../../state/proactiveCommands'
import { ErrorBoundary } from '../../../../ui/ErrorBoundary'
import { Modal } from '../../../../ui/Modal'
import { focusAskedFor } from '../../../../ui/focusUnlessTyping'
import { CheckboxSetting } from '../../fields/CheckboxSetting'

/**
 * Turning proactive mode on: one box per kind of processing, each saying who receives what and when.
 * Nothing is ticked unless already allowed; Continue allows the ticked ones and switches the mode on,
 * so a kind left unticked stays held by privacy mode. Cancel changes nothing.
 */
export function ProactiveConsentDialog({ features, onDone }: { features: readonly string[]; onDone: () => void }): JSX.Element {
  const status = usePrivacy()
  // Keyed by the ids in `features`, which are read from the privacy status rather than imported.
  const consents: Record<string, unknown> = status.consents
  const disclosures: Record<string, PrivacyDisclosure | undefined> = status.disclosures
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(features.filter((f) => consents[f] !== undefined)))
  const toggle = (f: string, on: boolean): void => {
    setTicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(f)
      else next.delete(f)
      return next
    })
  }
  const proceed = (): void => {
    for (const f of features) if (ticked.has(f) && consents[f] === undefined && isPrivacyFeature(f)) grantPrivacy(f)
    saveProactive({ enabled: true })
    onDone()
  }
  return (
    <ErrorBoundary label="This dialog">
      <Modal testId="proactive-consent-dialog" titleId="proactive-consent-title" onClose={onDone}>
        <h2 id="proactive-consent-title">Turn on proactive Regent?</h2>
        <p>Tick what Regent may do on its own. Anything left unticked stays off while privacy mode is on.</p>
        <div className="proactive-consents">
          {features.map((f) => {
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
        <div className="modal-actions">
          <button className="btn" data-testid="proactive-consent-cancel" ref={focusAskedFor} onClick={onDone}>Cancel</button>
          <button className="btn primary" data-testid="proactive-consent-continue" onClick={proceed}>Continue</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}
