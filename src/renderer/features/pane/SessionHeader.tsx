import type { PtyId } from '@shared/domain/ids'
import { type JSX, useMemo } from 'react'
import type { SessionNode } from '@shared/types'
import { useOpenSession, useWorkspaceSelector } from '../workspace'
import { EditableSessionTitle } from './EditableSessionTitle'
import type { Handoff } from './useTerminalHandoff'
import type { PendingTabInfo } from './paneTypes'
import { LinkedTitle } from './LinkedTitle'
import { useMrStatuses } from '../../state/useMrStatuses'
import { useLibraryState } from '../../state/libraryStateStore'
import { useSeveralProviders } from '../../state/providersStore'
import { ProviderBadge } from '../../ui/ProviderBadge'
import { flattenTree } from '@shared/treeWalk'
import { treeStore } from '../../state/treeStore'
import { tooltip } from '@shared/text'

/** The session this one was switched from, and the ones switched from it: the only way between them. */
function SessionLinks({ session }: { session: SessionNode }): JSX.Element | null {
  const tree = treeStore.useTree()
  const open = useOpenSession()
  const { back, forward } = useMemo(() => {
    const all = flattenTree(tree)
    return {
      back: session.continuedFrom === null ? undefined : all.get(session.continuedFrom),
      forward: [...all.values()].filter((s) => s.continuedFrom === session.sessionId),
    }
  }, [tree, session.continuedFrom, session.sessionId])
  if (back === undefined && forward.length === 0) return null
  const link = (to: SessionNode, testId: string): JSX.Element => (
    <button type="button" className="session-link" data-testid={testId} title={tooltip(to.title)} onClick={() => { open(to.sessionId) }}>
      {to.title}
    </button>
  )
  return (
    <div className="session-links muted">
      {back !== undefined && <span className="session-link-line">Continues {link(back, 'session-link-back')}</span>}
      {forward.map((s) => <span key={s.sessionId} className="session-link-line">Continued in {link(s, 'session-link-forward')}</span>)}
    </div>
  )
}

/** The title (editable), with the folder in its tooltip, and the wait-for-Claude line while a handoff is pending. */
export function SessionHeader({
  activePending, activeSession, handoff, onRenamePending, onRenameSession,
}: {
  activePending: PendingTabInfo | null
  activeSession: SessionNode | null
  handoff: Handoff | null
  onRenamePending: (ptyId: PtyId, title: string) => void
  onRenameSession: (session: SessionNode, title: string) => void
}): JSX.Element {
  const cwd = activePending !== null ? activePending.cwd : activeSession?.cwd
  const title = activePending !== null ? activePending.label : activeSession?.title
  const mrStatuses = useMrStatuses(activeSession?.sessionId ?? null, activeSession?.title ?? '')
  const { regentNudged } = useLibraryState()
  const nudgedAt = activeSession === null ? undefined : regentNudged[activeSession.sessionId]
  const several = useSeveralProviders()
  const pendingProvider = useWorkspaceSelector((s) => (activePending === null ? undefined : s.pending.get(activePending.ptyId)?.provider))
  const provider = pendingProvider ?? activeSession?.provider ?? 'claude'
  return (
    <header className="session-header" data-agent={several ? true : undefined}>
      {several && <ProviderBadge provider={provider} />}
      <h1
        data-testid="session-title" className="session-title-heading" data-cwd={cwd}
        title={title === undefined ? undefined : tooltip(`${title}\n${cwd ?? ''}`)}
      >
        {activePending !== null ? (
          <>
            New session &middot;{' '}
            <EditableSessionTitle
              key={activePending.ptyId}
              tabKey={activePending.ptyId}
              title={activePending.label}
              onRename={(t) => onRenamePending(activePending.ptyId, t)}
            />
          </>
        ) : activeSession !== null ? (
          <EditableSessionTitle
            key={activeSession.sessionId}
            tabKey={activeSession.sessionId}
            title={activeSession.title}
            shown={<LinkedTitle sessionId={activeSession.sessionId} title={activeSession.title} statuses={mrStatuses} />}
            onRename={(t) => onRenameSession(activeSession, t)}
          />
        ) : null}
      </h1>
      {activeSession !== null && activePending === null && <SessionLinks session={activeSession} />}
      {nudgedAt !== undefined && (
        <span className="regent-nudged muted" data-testid="regent-nudged" title="Regent sent this session a message">
          Regent nudged &middot; {new Date(nudgedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      )}
      {handoff !== null && (
        <p className="resume-handoff" data-testid="resume-handoff" role="status">
          <span className="muted">Moving to the terminal after {handoff.waitingFor}…</span>
          <button
            className="btn"
            data-testid="resume-handoff-now"
            title="Stop the chat now — whatever it is doing, and its background tasks stop with it"
            onClick={handoff.onSwitchNow}
          >
            Switch now
          </button>
          <button className="btn" data-testid="resume-handoff-cancel" onClick={handoff.onCancel}>Cancel</button>
        </p>
      )}
    </header>
  )
}
