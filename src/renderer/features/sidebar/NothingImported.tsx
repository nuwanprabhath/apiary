import type { JSX } from 'react'
import { PROVIDER_IDS, type ProviderId, type SessionProvider } from '@shared/domain/ids'
import { canStart, type ProviderInfo } from '@shared/domain/provider'
import type { DiscoveredSession } from '@shared/domain/session'
import { agentText } from '@shared/providers'
import { agentSection } from '../../state/agentSection'
import { useDiscovered } from '../../state/discoveredStore'
import { useLookForPrograms, useProviders } from '../../state/providersStore'
import { remoteHost } from '../../state/windowParams'
import { ProviderBadge } from '../../ui/ProviderBadge'
import { useDialogActions } from '../dialogs'

interface Agent {
  id: SessionProvider
  version: string | null
  /** Null for one that is off and has no sessions: its button says it. */
  detail: string | null
  /** What its page in Settings is opened for, when it cannot start before that. */
  toDo: { id: ProviderId; label: string } | null
}

function detailOf(sessions: number, removed: number, info: ProviderInfo | undefined): string {
  if (sessions > 0) return `${sessions.toLocaleString()} ${sessions === 1 ? 'session' : 'sessions'}`
  if (removed > 0) return `${removed.toLocaleString()} removed`
  if (info?.readiness === 'not-found') return 'Not found'
  return info?.readiness === 'too-old' ? 'Too old' : 'No sessions found'
}

function toDoOf(info: ProviderInfo | undefined): Agent['toDo'] {
  if (info === undefined) return null
  if (info.readiness === 'off') return info.version === null ? null : { id: info.id, label: 'Switch on…' }
  return info.readiness === 'not-found' || info.readiness === 'too-old' ? { id: info.id, label: 'Set it up' } : null
}

/** The agents worth naming: those with sessions here, those that are on, and those installed but off. */
function agentsHere(found: readonly DiscoveredSession[], providers: readonly ProviderInfo[]): Agent[] {
  return [...PROVIDER_IDS, 'unknown' as const].flatMap((id) => {
    const info = providers.find((p) => p.id === id)
    const all = found.filter((s) => s.provider === id)
    const removed = all.filter((s) => s.removed).length
    const toDo = toDoOf(info)
    const off = info?.readiness === 'off' && toDo !== null
    if (all.length === 0 && !off && info?.enabled !== true) return []
    const version = info !== undefined && (off || canStart(info.readiness)) ? info.version : null
    return [{ id, version, detail: off && all.length === 0 ? null : detailOf(all.length - removed, removed, info), toDo }]
  })
}

/** The sidebar with nothing imported: which agents and sessions are on this computer, and the way to import them. */
export function NothingImported(): JSX.Element {
  useLookForPrograms()
  const found = useDiscovered()
  const { providers } = useProviders()
  const { importSessions, openSettings } = useDialogActions()
  const nothingToImport = found?.every((s) => s.imported) === true
  return (
    <div className="empty nothing-imported" data-testid="sidebar-empty">
      <p>No sessions imported yet.</p>
      {found !== null && (
        <>
          <p className="muted" id="agents-here">On {remoteHost() ?? 'this computer'}:</p>
          <ul className="agents-here" aria-labelledby="agents-here">
            {agentsHere(found, providers).map(({ toDo, ...a }) => (
              <li key={a.id} data-testid={`agent-here-${a.id}`}>
                <ProviderBadge provider={a.id} />
                <span className="agent-here-name">{agentText(a.id).label}{a.version !== null && <span className="muted"> {a.version}</span>}</span>
                {a.detail !== null && <span className="muted">{a.detail}</span>}
                {toDo !== null && (
                  <button className="btn small" data-testid={`agent-here-settings-${a.id}`} onClick={() => { openSettings(agentSection(toDo.id)) }}>{toDo.label}</button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {nothingToImport
        ? (
          <div className="muted" data-testid="nothing-to-import">
            <p>Start one with <strong>File &gt; New Session in Folder</strong>.</p>
            <p>Claude&apos;s are read from ~/.claude/projects, or CLAUDE_CONFIG_DIR when that is set.</p>
          </div>
        )
        : (
          <>
            <button className="btn primary" data-testid="sidebar-import" onClick={importSessions}>Import Sessions…</button>
            <p className="muted">Choose which ones to show. Also under <strong>File &gt; Import Sessions</strong>.</p>
          </>
        )}
    </div>
  )
}
