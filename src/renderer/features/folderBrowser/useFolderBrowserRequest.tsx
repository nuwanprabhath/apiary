import { type JSX, useCallback, useRef, useState } from 'react'
import type { SessionStart } from '@shared/domain/provider'
import type { NewSessionInfo } from '@shared/domain/session'
import { DialogBoundary } from '../dialogs'
import { FolderBrowserDialog } from './FolderBrowserDialog'
import { startSessionInBrowsedFolder } from '../../state/folderBrowser'

/**
 * Asks for a folder on the work machine. `request(start)` shows the browser and resolves with the
 * session it started with the agent `start` names, or null when it was closed; `element` is the dialog to render while one is open.
 */
export function useFolderBrowserRequest(host: string | null): {
  request: (start?: SessionStart) => Promise<NewSessionInfo | null>
  element: JSX.Element | null
} {
  // What the open request asked for, or null while none is open.
  const [asked, setAsked] = useState<{ start: SessionStart | undefined } | null>(null)
  const settle = useRef<((info: NewSessionInfo | null) => void) | null>(null)

  const finish = useCallback((info: NewSessionInfo | null): void => {
    settle.current?.(info)
    settle.current = null
    setAsked(null)
  }, [])
  const request = useCallback((start?: SessionStart): Promise<NewSessionInfo | null> => {
    settle.current?.(null) // a second request replaces the first
    return new Promise((resolve) => {
      settle.current = resolve
      setAsked({ start })
    })
  }, [])

  const element = asked !== null && host !== null
    ? (
      // A fault in the dialog shows `DialogBoundary`'s own closable dialog instead of blanking the
      // window; closing it, like closing the browser, resolves the request with nothing.
      <DialogBoundary onClose={() => { finish(null) }}>
        <FolderBrowserDialog
          host={host} verb="Start session in"
          choose={(id) => startSessionInBrowsedFolder(id, ...(asked.start === undefined ? [] : [asked.start])).then(finish)}
          onClose={() => { finish(null) }}
        />
      </DialogBoundary>
    )
    : null
  return { request, element }
}
