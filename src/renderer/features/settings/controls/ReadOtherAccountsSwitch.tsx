import type { JSX } from 'react'
import { hasSeveralAccounts, useAccounts } from '../../../state/accountsStore'
import { saveInstantSetting, useAppSettings } from '../../../state/settingsStore'
import { describeError } from '../../../ui/errors'
import { Switch } from '../../../ui/Switch'

/** With one account there are no others to read. */
export const useReadOtherAccountsOffered = (): boolean => hasSeveralAccounts(useAccounts())

export function ReadOtherAccountsSwitch({ onError }: { onError: (error: string) => void }): JSX.Element {
  return (
    <Switch
      checked={useAppSettings().readOtherAccounts}
      label="Let residents read sessions from your other Claude accounts"
      onChange={(readOtherAccounts) => { saveInstantSetting({ readOtherAccounts }).catch((e: unknown) => { onError(describeError(e).message) }) }}
    />
  )
}
