import type { JSX } from 'react'
import type { PrivacyFeature, PrivacyStatus } from '@shared/domain/privacy'
import { formatDay } from '@shared/time'

function stateLine(status: PrivacyStatus, feature: PrivacyFeature): string {
  if (!status.strict) return 'Allowed (privacy mode is off)'
  const consent = status.consents[feature]
  if (consent === undefined) return 'Not allowed'
  return consent.source === 'migrated' ? 'Allowed — you had this on in an earlier version' : `Allowed on ${formatDay(consent.grantedAt)}`
}

/** Whether a row's data may leave, beside the button that changes it. */
export function State({ on, children }: { on: boolean; children: string }): JSX.Element {
  return <span className="privacy-state" data-on={on}>{children}</span>
}

export function ConsentState({ status, feature }: { status: PrivacyStatus; feature: PrivacyFeature }): JSX.Element {
  return <State on={!status.strict || status.consents[feature] !== undefined}>{stateLine(status, feature)}</State>
}
