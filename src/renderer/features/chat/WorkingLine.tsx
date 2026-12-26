import { type JSX, useEffect, useState } from 'react'
import type { ChatRetry } from '@shared/domain/chat'
import { formatDuration } from '@shared/time'
import { busyColorFor } from '@shared/domain/busyAnimation'
import { useAppSettings } from '../../state/settingsStore'
import { useAgentBusy, useAgentName } from '../../ui/message/MessageRow'
import { AgentBusyGlyph } from './AgentBusyGlyph'

const VERB_MS = 3000

function tryingAgain({ nextAtMs }: ChatRetry, now: number): string {
  const left = (nextAtMs ?? 0) - now
  return left < 1000 ? 'Trying again…' : `Trying again in ${formatDuration(left)}`
}

/**
 * The line under the conversation while Claude is working, as the extension and the CLI show it:
 * the agent's glyph (Claude's is the one chosen in Settings → Themes; it moves in CSS, so the clock
 * here only ticks seconds), its word (Claude's changes; `busy` in `shared/providers/`), and how long it has been at it. While a thinking block is
 * streaming it says so, with Claude's running token estimate; Esc stops it (the composer listens).
 * A screen reader hears the state ("Claude is working") once; the verb and the clock change every
 * few seconds and are hidden from it, or it would read "N s" all turn long. `interruptible` is false
 * for a turn running in the session's terminal, which the message box's Esc does not stop.
 */
export function WorkingLine({ since, thinkingTokens, retry = null, interruptible = true }: {
  since: number | null
  thinkingTokens: number | null
  /** The agent's wait before it tries a failed step again. */
  retry?: ChatRetry | null
  interruptible?: boolean
}): JSX.Element {
  const agent = useAgentName()
  const { glyph, workingWords } = useAgentBusy()
  const [now, setNow] = useState(() => Date.now())
  // With no `since`, the turn is timed from when this line appeared.
  const [shownAt] = useState(now)
  const { busyAnimation, busyAnimationColor } = useAppSettings()
  useEffect(() => {
    // eslint-disable-next-line apiary/no-polling-in-features -- the elapsed seconds and the verb; there is nothing to push or share
    const timer = window.setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { window.clearInterval(timer) }
  }, [])

  const start = since ?? shownAt
  const elapsedMs = Math.max(0, now - start)
  // Seeded by when the turn started, so two windows on the same turn say the same word.
  const verb = workingWords[(Math.floor(start / 1000) + Math.floor(elapsedMs / VERB_MS)) % workingWords.length]
  const doing = retry !== null ? tryingAgain(retry, now) : `${thinkingTokens !== null ? 'Thinking' : verb}…`
  const detail = [...(retry !== null ? [retry.reason] : []), formatDuration(elapsedMs)]
  if (thinkingTokens !== null) detail.push(`↓ ${thinkingTokens.toLocaleString()} tokens`)
  if (interruptible) detail.push('esc to interrupt')

  return (
    <div className="chat-working" data-testid="chat-working" data-busy-color={glyph === 'chosen' ? busyColorFor(busyAnimation, busyAnimationColor) : glyph}>
      <span className="visually-hidden" role="status">{retry !== null ? `${agent} waits to try again` : `${agent} is ${thinkingTokens !== null ? 'thinking' : 'working'}`}</span>
      <span className="chat-working-glyph"><AgentBusyGlyph /></span>
      <span className="chat-working-verb" aria-hidden="true">{doing}</span>
      <span className="chat-working-detail" aria-hidden="true">({detail.join(' · ')})</span>
    </div>
  )
}
