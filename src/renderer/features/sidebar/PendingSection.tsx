import type { PtyId } from '@shared/domain/ids'
import type { JSX } from 'react'
import { CloseIcon } from '../../ui/icons'
import { useSeveralProviders } from '../../state/providersStore'
import { ProviderBadge } from '../../ui/ProviderBadge'
import { useWorkspaceSelector } from '../workspace'
import { agentText } from '@shared/providers'
import { tooltip } from '@shared/text'

/** A new-session pty still awaiting its first JSONL, listed so it stays reachable while it resolves. */
export interface PendingSessionSummary {
  ptyId: PtyId
  label: string
  cwd: string
}

/**
 * Sessions started here that have no name yet: an agent writes a session and its title only
 * once there is a first message, so until then all there is to show is the folder. Only the
 * ones with no tab in any window are listed (an open one is in Active).
 */
export function PendingSection({ pending, onSelect, onStop }: {
  pending: PendingSessionSummary[]
  onSelect: (ptyId: PtyId) => void
  /** The row's stop button. */
  onStop?: (ptyId: PtyId) => void
}): JSX.Element {
  const several = useSeveralProviders()
  const starting = useWorkspaceSelector((s) => s.pending)
  return (
    <section className="pending-section" data-testid="pending-section">
      <div
        className="pinned-header pending-header"
        title="Sessions started here that are not showing in any window. A session gets its name with its first message."
      >
        <span className="pinned-label">Unnamed, running</span>
        <span className="pinned-count">{pending.length}</span>
      </div>
      <ul className="pending-list" data-testid="pending-list">
        {pending.map((p) => {
          const provider = starting.get(p.ptyId)?.provider ?? 'claude'
          return (
            <li key={p.ptyId} className="session-row-wrap">
              <button
                className="session-row"
                data-testid="pending-session-item"
                onClick={() => onSelect(p.ptyId)}
                title={tooltip(p.cwd)}
              >
                <span className="live-dot" aria-label="running" />
                {several && <ProviderBadge provider={provider} />}
                <span className="session-title">New session &middot; {p.label}</span>
              </button>
              {onStop !== undefined && (
                <button
                  className="row-action"
                  data-testid="pending-stop"
                  title={`Stop ${agentText(provider).label}`}
                  aria-label={`Stop new session in ${p.label}`}
                  onClick={() => onStop(p.ptyId)}
                >
                  <CloseIcon />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
