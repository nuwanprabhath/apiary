import { type JSX, useState } from 'react'
import type { RemoteStatus } from '@shared/domain/remote'
import { versionGap } from '@shared/domain/remoteVersions'
import { AlertIcon, RefreshIcon } from '../../ui/icons'
import { closeThisWindow, connectRemote, remoteFailureText } from '../../state/remote'

/**
 * The strip a remote window shows once its connection is gone. It sits in the layout's flow, below
 * the title bar, so it pushes the content down rather than covering it. Reconnect opens a fresh
 * window through main, so on success this one has nothing left to show and closes. When the two
 * machines run different versions it says which, and which one to update, in place of "Disconnected".
 */
export function RemoteBanner({ status }: { status: RemoteStatus }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reconnect = (): void => {
    setBusy(true)
    setError(null)
    connectRemote(status.host).then(
      closeThisWindow,
      (thrown: unknown) => { setError(remoteFailureText(thrown)); setBusy(false) },
    )
  }

  if (status.state === 'reconnecting') {
    return (
      <div className="remote-banner reconnecting" data-testid="remote-banner">
        <RefreshIcon className="remote-banner-icon spinner" />
        <div className="remote-banner-text">
          {/* The live region says the state once; the counter beside it ticks, so it is hidden from a screen reader. */}
          <div className="remote-banner-head">
            <strong role="status">Reconnecting to {status.host}…</strong>
            {status.attempt !== undefined && <span aria-hidden="true" data-testid="remote-banner-attempt"> (attempt {status.attempt})</span>}
          </div>
          {status.message !== undefined && <span data-testid="remote-banner-message">{status.message}</span>}
        </div>
        <div className="remote-banner-actions">
          <button className="btn small" data-testid="remote-close-window" onClick={closeThisWindow}>Close window</button>
        </div>
      </div>
    )
  }

  const message = error ?? status.message
  const gap = message === undefined ? null : versionGap(message)
  const said = gap === null
    ? { head: `Disconnected from ${status.host}.`, detail: message }
    : {
        head: `${status.host}${gap.older === gap.host ? '' : ' now'} runs Apiary ${gap.theirs} and this machine runs ${gap.ours}.`,
        detail: `Update Apiary on ${gap.older === gap.host ? status.host : gap.older} to reconnect.`,
      }

  return (
    <div className="remote-banner" role="alert" data-testid="remote-banner">
      <AlertIcon className="remote-banner-icon" />
      <div className="remote-banner-text">
        <strong>{said.head}</strong>
        {said.detail !== undefined && <span data-testid="remote-banner-message">{said.detail}</span>}
      </div>
      <div className="remote-banner-actions">
        <button className="btn small" data-testid="remote-reconnect" disabled={busy} onClick={reconnect}>
          {busy ? 'Reconnecting…' : 'Reconnect'}
        </button>
        <button className="btn small" data-testid="remote-close-window" onClick={closeThisWindow}>Close window</button>
      </div>
    </div>
  )
}
