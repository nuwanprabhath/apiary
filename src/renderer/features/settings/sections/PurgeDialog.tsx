import { type JSX, useState } from 'react'
import type { PurgeItem, PurgeRequest, PurgeResult } from '@shared/domain/privacy'
import type { SessionProvider } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { useProvidersInUse } from '../../../state/providersStore'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { Modal } from '../../../ui/Modal'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'
import { errorMessage } from '@shared/errors'
import { purgePrivacyData } from '../../../state/privacyStore'

/** Why deleting a chat's copy can lose it, whichever agent it was with. */
export const ONLY_COPY = 'For some chats Apiary’s copy may be the only one left.'

const ITEMS: { key: PurgeItem; label: string }[] = [
  { key: 'searchIndex', label: 'Search index (rebuilt from your sessions)' },
  { key: 'digests', label: 'Topic digests' },
  { key: 'logs', label: 'Diagnostic logs and heap snapshots' },
  { key: 'residentHistory', label: 'Resident chats, notes and what they keep (MR desk drafts, Scout\'s tickets, with your notes and backlog), sessions\' escalations to Regent, and the sessions Regent watches with the messages it sent them' },
  { key: 'slackMessages', label: 'Slack messages' },
  { key: 'pastedImages', label: 'Pasted images' },
  { key: 'scheduledLogs', label: 'Scheduled-message logs' },
  { key: 'sessionMetadata', label: 'Session names and notes' },
  { key: 'proactiveData', label: 'Proactive mode: offers, goals, activity, learned rules, routines, status commands and the GitLab token' },
  { key: 'providerJournals', label: `Apiary’s copies of chats. ${ONLY_COPY} Once purged, they cannot be brought back.` },
]

const DEFAULTS: PurgeRequest = {
  searchIndex: true, digests: true, logs: true, residentHistory: true,
  slackMessages: true, pastedImages: true, scheduledLogs: true, sessionMetadata: false, proactiveData: true,
}

function size(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} bytes`
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const labelOf = (key: PurgeItem | 'slackPosts'): string => (key === 'slackPosts' ? 'Regent’s Slack posts' : ITEMS.find((i) => i.key === key)?.label ?? key)

/** Apiary keeps a copy of the chats that only the agent's own program can open. */
const isCopied = (provider: SessionProvider): boolean => provider === 'unknown' || PROVIDERS[provider].text.historyFolder === null

/** ", such as Claude’s sessions in ~/.claude/projects": the folders a person can check for themselves. */
function ownFolders(providers: readonly SessionProvider[]): string {
  const folders = providers.flatMap((p) => {
    if (p === 'unknown') return []
    const { label, historyFolder } = PROVIDERS[p].text
    return historyFolder === null ? [] : [`${label}’s sessions in ${historyFolder}`]
  })
  return folders.length === 0 ? '' : `, such as ${folders.join(' and ')}`
}

/** Pick what to delete, confirm, then read what was freed and what could not be removed. */
export function PurgeDialog({ onClose, initialResult }: { onClose: () => void; initialResult?: PurgeResult }): JSX.Element {
  const [request, setRequest] = useState<PurgeRequest>(DEFAULTS)
  const [result, setResult] = useState<PurgeResult | null>(initialResult ?? null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inUse = [...useProvidersInUse()]
  const items = ITEMS.filter((i) => i.key !== 'providerJournals' || inUse.some(isCopied))
  const anyChecked = items.some((i) => request[i.key])

  const confirm = (): void => {
    setBusy(true)
    setError(null)
    purgePrivacyData(request).then(setResult).catch((e: unknown) => { setError(errorMessage(e)) }).finally(() => { setBusy(false) })
  }

  return (
    <ErrorBoundary label="This dialog">
      <Modal testId="privacy-purge-dialog" titleId="privacy-purge-title" onClose={onClose}>
        <h2 id="privacy-purge-title">Purge Apiary data</h2>
        {result === null ? (
          <>
            <div className="privacy-purge-items">
              {items.map((i) => (
                <label key={i.key} className="privacy-check">
                  <input
                    type="checkbox" data-testid={`privacy-purge-${i.key}`} checked={request[i.key] ?? false}
                    onChange={(e) => { setRequest((r) => ({ ...r, [i.key]: e.target.checked })) }}
                  />
                  <span>{i.label}</span>
                </label>
              ))}
            </div>
            <p className="settings-help">What an agent keeps itself is not touched{ownFolders(inUse)}.</p>
            {error !== null && <p className="settings-help privacy-error" role="alert" data-testid="privacy-purge-error">{error}</p>}
            <div className="modal-actions">
              <button className="btn" data-testid="privacy-purge-cancel" ref={focusAskedFor} onClick={onClose}>Cancel</button>
              <button className="btn danger" data-testid="privacy-purge-confirm" disabled={!anyChecked || busy} onClick={confirm}>Purge</button>
            </div>
          </>
        ) : (
          <>
            <div data-testid="privacy-purge-result" role="status">
              <p>Freed {size(result.removedBytes)}.</p>
              {result.failed.length > 0 && (
                <ul className="privacy-failures">
                  {result.failed.map((f) => <li key={f.item}>{labelOf(f.item)}: {f.reason}</li>)}
                </ul>
              )}
            </div>
            <div className="modal-actions">
              <button className="btn primary" data-testid="privacy-purge-done" ref={focusAskedFor} onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </Modal>
    </ErrorBoundary>
  )
}
