import { type JSX, useState } from 'react'
import { isSignInToken, signInDaysLeft, type AccountInfo } from '@shared/domain/accounts'
import { errorMessage } from '@shared/errors'
import { formatDay } from '@shared/time'
import { setAccountSignIn } from '../../../state/accountsStore'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'

/** What the account's detail line adds about its token: when it stops working, or a warning in its last two weeks. */
export function SignInStatus({ account, now }: { account: AccountInfo; now: number }): JSX.Element | null {
  const info = account.signIn
  if (info === null) return null
  const left = signInDaysLeft(info, now)
  if (left === null) {
    return <span className="settings-line" data-testid={`account-sign-in-${account.id}`}>Signs in with a token until {formatDay(info.expiresAt)}</span>
  }
  const when = left === 0 ? 'has stopped working' : `stops working in ${String(left)} ${left === 1 ? 'day' : 'days'}`
  return (
    <span className="settings-line account-sign-in-warning" role="status" data-testid={`account-sign-in-${account.id}`}>
      The sign-in token {when}. Run <code>claude setup-token</code> and paste the new one.
    </span>
  )
}

/**
 * Pastes a `claude setup-token` token for the account. Main seals it with the system keychain and
 * never sends it back, so the field always starts empty; Remove token takes the stored one away.
 */
export function SignInTokenEditor({ account, onDone }: { account: AccountInfo; onDone: () => void }): JSX.Element {
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const apply = async (next: string | null): Promise<void> => {
    if (next !== null && !isSignInToken(next)) {
      setError('That is not a sign-in token: run claude setup-token and paste the line that starts sk-ant-oat.')
      return
    }
    setBusy(true)
    setError(null)
    try { await setAccountSignIn(account.id, next); onDone() } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  const save = (): void => { void apply(token.trim()) }
  return (
    <div className="settings-field" data-testid={`account-token-editor-${account.id}`}>
      <label className="settings-field-label" htmlFor={`account-token-${account.id}`}>Sign-in token</label>
      <span className="settings-help">
        Run <code>claude setup-token</code> in a terminal and paste the token it prints. This account&apos;s Claude sessions and
        residents then stay signed in for a year without a browser login. It is kept in the system keychain and never shown again.
      </span>
      <div className="account-add-line">
        <input
          id={`account-token-${account.id}`} className="search account-add-input" type="password" autoComplete="off" spellCheck={false}
          data-testid={`account-token-input-${account.id}`}
          value={token}
          placeholder="sk-ant-oat01-…"
          ref={focusAskedFor}
          onChange={(e) => { setToken(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); save() }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDone() }
          }}
        />
        <button className="btn primary" data-testid={`account-token-save-${account.id}`} disabled={busy || token.trim() === ''} onClick={save}>Save</button>
        {account.signIn !== null && (
          <button className="btn settings-destructive" data-testid={`account-token-remove-${account.id}`} disabled={busy} onClick={() => { void apply(null) }}>Remove token</button>
        )}
        <button className="btn quiet" data-testid={`account-token-cancel-${account.id}`} onClick={onDone}>Cancel</button>
      </div>
      {error !== null && <span className="settings-help remote-pairing-error" role="alert" data-testid={`account-token-error-${account.id}`}>{error}</span>}
    </div>
  )
}
