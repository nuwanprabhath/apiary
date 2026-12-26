import { useEffect, useState } from 'react'
import { useNotifications } from '../../ui/notifications'
import { onRemoteConnecting } from '../../state/remote'

/** "Connecting to <host>…", up for as long as main says a connect to it is still running. */
export function useConnectingNotice(): void {
  const [hosts, setHosts] = useState<string[]>([])
  useEffect(() => onRemoteConnecting(setHosts), [])
  const { notify, dismiss } = useNotifications()
  // One string, so a list that says the same hosts again leaves the notices alone.
  const names = hosts.join('\n')
  useEffect(() => {
    const shown = names === '' ? [] : names.split('\n').map((host) => notify({ kind: 'progress', message: `Connecting to ${host}…` }))
    return () => { shown.forEach(dismiss) }
  }, [names, notify, dismiss])
}
