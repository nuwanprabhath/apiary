import { useEffect, useLayoutEffect, useRef } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { useChatSettingRequest } from '../../state/chatSettingsStore'

/**
 * Opens the "/" menu when something outside it asks to show one of this chat's settings (the
 * composer's "Auto continue" pill), with that setting's row active.
 */
export function useOpenOnRequest(sessionId: SessionId | null, o: {
  open: boolean
  setOpen: (open: boolean) => void
  setQuery: (query: string) => void
  setActive: (index: number) => void
  indexOf: (settingId: string) => number
}): void {
  const request = useChatSettingRequest()
  const mine = request !== null && request.sessionId === sessionId ? request : null
  const seen = useRef(mine?.nonce ?? null)
  const pending = useRef<string | null>(null)
  const { setOpen, setQuery } = o

  useEffect(() => {
    if (mine === null || mine.nonce === seen.current) return
    seen.current = mine.nonce
    pending.current = mine.settingId
    setOpen(true)
    setQuery('')
  }, [mine, setOpen, setQuery])

  // After the open has rendered the rows, so the index is the one shown; before paint, so the
  // first row never flashes as the active one.
  useLayoutEffect(() => {
    if (pending.current === null || !o.open) return
    const at = o.indexOf(pending.current)
    pending.current = null
    if (at >= 0) o.setActive(at)
  })
}
