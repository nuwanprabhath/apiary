import { useEffect, useRef } from 'react'
import { useSendRequest } from '../../state/sendRequests'

/**
 * Sends what another part of the pane asked to send to this session (`requestSend`), through the
 * message box's own `send`, so it takes the same road a typed message would. The draft in the box
 * stays. A request made before this composer mounted was for an earlier one, and is not sent again.
 */
export function useRequestedSend(sessionId: string, send: (text: string) => Promise<void>): void {
  const request = useSendRequest(sessionId)
  const seen = useRef(request?.seq ?? 0)
  const latestSend = useRef(send)
  useEffect(() => { latestSend.current = send })
  useEffect(() => {
    if (request === null || request.seq <= seen.current) return
    seen.current = request.seq
    void latestSend.current(request.text)
  }, [request])
}
