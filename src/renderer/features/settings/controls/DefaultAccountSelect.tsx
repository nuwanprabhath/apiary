import type { JSX } from 'react'
import { errorMessage } from '@shared/errors'
import { setDefaultAccount, useAccounts } from '../../../state/accountsStore'

/** Saved at once; `onError` gets why it could not be, and null as a new choice is made. */
export function DefaultAccountSelect({ onError, name }: { onError: (error: string | null) => void; name?: string }): JSX.Element {
  const { accounts, defaultId } = useAccounts()
  return (
    <select
      className="theme-model"
      data-testid="account-default-select"
      aria-label={name}
      value={defaultId}
      onChange={(e) => {
        onError(null)
        const picked = accounts.find((a) => a.id === e.target.value)
        if (picked === undefined) return
        setDefaultAccount(picked.id).catch((err: unknown) => { onError(errorMessage(err)) })
      }}
    >
      {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
    </select>
  )
}
