import type { JSX } from 'react'
import type { TabView } from '@shared/domain/tabs'
import { PROVIDERS } from '@shared/providers'
import type { SessionNode } from '@shared/types'
import { useCapabilities, useOffAgent } from '../../state/providersStore'
import { askForSurface, endSurfaceAsk } from '../../state/surfaceAsk'

interface Props {
  session: SessionNode
  view: TabView
  hasTerminal: boolean
  onView: (key: string, view: TabView) => void
  /** From `useTerminalHandoff`: starting the terminal, which may wait for a busy chat. */
  handoff: { resume: () => void; chatRunning: boolean; pending: boolean }
}

/**
 * Chat | Terminal, in the tab bar. With a terminal running both segments switch the view; with
 * none, the Terminal segment starts one (resume), so the one control covers what "Resume in
 * terminal" used to. The outlined segment is the view in front.
 */
export function ViewToggle({ session, view, hasTerminal, onView: setView, handoff }: Props): JSX.Element | null {
  const { provider } = session
  const off = useOffAgent(provider) !== null
  const { changeSurface } = useCapabilities(provider).sessions
  // An agent that is off or unknown has no terminal to start; one still running can be looked at.
  if (provider === 'unknown' || (off && !hasTerminal)) return null
  const { resume: onResume, chatRunning, pending } = handoff
  const onView = (v: TabView): void => { setView(session.sessionId, v) }
  const chatStays = chatRunning && !changeSurface
  const { product, label } = PROVIDERS[provider].text
  const resumeLabel = chatRunning ? 'Continue in terminal' : 'Resume in terminal'
  return (
    <div className="view-toggle" data-testid="view-toggle">
      <button
        type="button" className="view-toggle-segment" data-testid="view-transcript"
        data-active={view === 'transcript'} aria-pressed={view === 'transcript'}
        onClick={() => { endSurfaceAsk(session.sessionId); onView('transcript') }}
      >
        Chat
      </button>
      {hasTerminal ? (
        <button
          type="button" className="view-toggle-segment" data-testid="view-terminal"
          data-active={view === 'terminal'} aria-pressed={view === 'terminal'}
          onClick={() => { askForSurface(session.sessionId, 'terminal'); onView('terminal') }}
        >
          <span className="live-dot" data-testid="session-live-dot" aria-label="running" />
          Terminal
        </button>
      ) : (
        <button
          type="button" className="view-toggle-segment" data-testid="resume-button"
          data-active="false" aria-pressed="false"
          data-cwd-exists={session.cwdExists}
          disabled={!session.cwdExists || pending || chatStays}
          aria-label={resumeLabel}
          title={!session.cwdExists
            ? 'This folder no longer exists'
            : chatStays
              ? `${label} cannot take a conversation from a chat to its terminal`
              : chatRunning
                ? `Carry on this conversation in ${product}’s own terminal — once ${label} is done with what it is doing`
                : 'Resume in an embedded terminal'}
          onClick={onResume}
        >
          Terminal{pending ? '…' : ''}
        </button>
      )}
    </div>
  )
}
