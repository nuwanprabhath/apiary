import { type JSX, useState } from 'react'
import type { UpdateStatusPayload } from '@shared/api'
import { describeCheck } from '../../update'
import { checkForUpdate } from '../../../state/updateStore'
import { describeError } from '../../../ui/errors'
import { ActionButton } from './ActionButton'

/** False where this build has no updater to ask: a dev run, or a platform without one. */
export const hasUpdater = (update: UpdateStatusPayload | null): boolean => update !== null && update.capability.kind !== 'unsupported'

interface UpdateCheck {
  /** A check the user pressed for is running. */
  checking: boolean
  /** What the last one came back with. */
  result: string | null
  check: () => void
}

export function useUpdateCheck(): UpdateCheck {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const check = (): void => {
    setChecking(true)
    setResult(null)
    // The answer comes from what this call resolves with, not from the pushed
    // status: see describeCheck for why the push is not enough here.
    void checkForUpdate()
      .then((status) => { setResult(describeCheck(status)) })
      .catch((e: unknown) => { setResult(`Could not check — ${describeError(e).message}`) })
      .finally(() => { setChecking(false) })
  }
  return { checking, result, check }
}

export function CheckNowButton({ update, checking, check }: { update: UpdateStatusPayload | null } & Pick<UpdateCheck, 'checking' | 'check'>): JSX.Element {
  const canCheck = hasUpdater(update)
  return (
    <ActionButton
      testId="update-check-now" label="Check now" busyLabel={update?.phase === 'downloading' ? 'Check now' : 'Checking…'}
      busy={checking || update?.phase === 'checking' || update?.phase === 'downloading'}
      disabled={!canCheck} title={canCheck ? undefined : update?.capability.reason} onPress={check}
    />
  )
}
