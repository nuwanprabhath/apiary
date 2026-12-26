import { type RefObject, useEffect } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { endSurfaceAsk, useSurfaceAsked } from '../../state/surfaceAsk'
import { focusUnlessTyping } from '../../ui/focusUnlessTyping'

/** The message box of a chat the person just started has the keyboard, so their next key is the first of their message. */
export function useAskedFocus(sessionId: SessionId, box: RefObject<HTMLTextAreaElement | null>): void {
  const asked = useSurfaceAsked(sessionId, 'chat')
  useEffect(() => {
    if (!asked) return
    // The menu the start was picked from gives its button the focus back as it closes.
    const frame = requestAnimationFrame(() => {
      focusUnlessTyping(box.current)
      endSurfaceAsk(sessionId)
    })
    return () => { cancelAnimationFrame(frame) }
  }, [asked, sessionId, box])
}
