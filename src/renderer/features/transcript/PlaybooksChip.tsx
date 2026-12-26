import { type JSX, useRef, useState } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { PLAYBOOK_MODE_LABELS } from '@shared/playbooks/types'
import { CheckIcon, ListIcon, PencilIcon, RefreshIcon, SubmenuArrowIcon } from '../../ui/icons'
import { Menu } from '../../ui/Menu'
import { useAgentName } from '../../ui/message/MessageRow'
import { useNotifications } from '../../ui/notifications'
import { useEscape } from '../../ui/useEscape'
import { useOutsideDismiss } from '../../ui/useOutsideDismiss'
import { useEditPlaybook } from '../dialogs'
import { refreshPlaybooks, setPlaybooksPaused, usePlaybookSessionInfo } from '../../state/playbooksStore'

const RESTART_NOTE = 'Playbooks apply after a restart'

/** What "Start one now…" sends: Claude then calls `following`, which asks for the fill-ins as usual. */
const startMessage = (name: string): string => `Follow the playbook "${name}": call following.`

function StartMenu({ names, onStart }: { names: readonly string[]; onStart: (name: string) => void }): JSX.Element {
  return (
    <Menu className="playbooks-start-menu" testId="playbooks-start-menu">
      {names.map((name) => (
        <button key={name} type="button" role="menuitem" className="chat-menu-option" onClick={() => { onStart(name) }}>
          <span className="chat-menu-option-text">{name}</span>
        </button>
      ))}
    </Menu>
  )
}

interface Props {
  sessionId: SessionId
  /** Whether the session's claude is running (its chat or its terminal). */
  running: boolean
  /** The message box's own send, so a message goes where a typed one would. */
  send: (text: string) => Promise<void>
}

/**
 * The playbooks of the session's project, beside the model button; shown only when there are any.
 * Its menu lists them with the one followed last marked, pauses them in this session, asks
 * Claude to start one now, and reads them again (Refresh). A session whose claude started before
 * its project had playbooks has no server to call, so the chip says they apply after a restart and
 * its menu offers neither a pause nor a start, which would do nothing.
 */
export function PlaybooksChip({ sessionId, running, send }: Props): JSX.Element | null {
  const agent = useAgentName()
  const info = usePlaybookSessionInfo(sessionId, running)
  const editPlaybook = useEditPlaybook()
  const [open, setOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { notify, notifyError } = useNotifications()
  const root = useRef<HTMLDivElement | null>(null)
  const close = (): void => { setOpen(false); setStarting(false) }
  useEscape(close, { enabled: open })
  useOutsideDismiss(close, { enabled: open, inside: [root] })
  if (info === null || info.playbooks.length === 0) return null
  const stale = running && !info.launchedWith
  const label = stale ? RESTART_NOTE : `Playbooks ${String(info.playbooks.length)}`
  return (
    <div className="chat-mode playbooks-chip" ref={root}>
      <button
        type="button"
        className="chat-mode-button"
        data-testid="playbooks-chip"
        data-stale={stale}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={stale ? `${RESTART_NOTE}: this session’s ${agent} started before its project had playbooks` : 'Playbooks of this project'}
        onClick={() => { if (open) close(); else setOpen(true) }}
      >
        <ListIcon />
        <span className="playbooks-chip-label">{label}</span>
      </button>
      {open && (
        <Menu className="chat-menu playbooks-menu" testId="playbooks-menu">
          <div className="chat-menu-heading">Playbooks</div>
          {stale && <div className="playbooks-menu-note" data-testid="playbooks-restart-note">{RESTART_NOTE}: this session’s {agent} started before they were set up.</div>}
          {info.playbooks.map((p) => (
            <div key={p.id} className="playbooks-menu-row" data-testid="playbooks-menu-row" data-last={p.name === info.lastFollowed}>
              <span className="chat-menu-option-text">
                <span className="playbooks-menu-name" title={p.name}>{p.name}</span>
                <span className="chat-menu-option-desc">{PLAYBOOK_MODE_LABELS[p.mode]}</span>
              </span>
              {p.name === info.lastFollowed && <span className="playbooks-menu-last">Followed last</span>}
              {editPlaybook !== null && (
                <button
                  type="button"
                  className="icon-button playbooks-menu-edit"
                  data-testid={`playbooks-edit-${p.id}`}
                  aria-label={`Edit ${p.name}`}
                  title={`Edit ${p.name} in Settings`}
                  onClick={() => { close(); editPlaybook(p.id) }}
                >
                  <PencilIcon />
                </button>
              )}
            </div>
          ))}
          <div className="playbooks-menu-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="chat-menu-option"
            data-testid="playbooks-refresh"
            data-refreshing={refreshing}
            aria-busy={refreshing}
            disabled={refreshing}
            title="Read the playbooks again, with any added or changed since"
            onClick={() => {
              if (refreshing) return
              setRefreshing(true)
              refreshPlaybooks(sessionId)
                .then((n) => { notify({ message: n === 0 ? 'No playbooks found for this project' : `Playbooks refreshed: ${String(n)} available` }) })
                .catch((e: unknown) => { notifyError(e, 'Could not refresh playbooks') })
                .finally(() => { setRefreshing(false) })
            }}
          >
            <span className="chat-menu-option-text">Refresh playbooks</span>
            <RefreshIcon className={refreshing ? 'spinner' : undefined} />
          </button>
          {!stale && <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={info.paused}
            className="chat-menu-option"
            data-testid="playbooks-pause"
            onClick={() => { setPlaybooksPaused(sessionId, !info.paused); close() }}
          >
            <span className="chat-menu-option-text">Pause in this session</span>
            {info.paused && <CheckIcon />}
          </button>}
          {!stale && <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={starting}
            className="chat-menu-option"
            data-testid="playbooks-start"
            onClick={() => { setStarting(!starting) }}
          >
            <span className="chat-menu-option-text">Start one now…</span>
            <SubmenuArrowIcon />
          </button>}
          {starting && !stale && (
            <StartMenu names={info.playbooks.map((p) => p.name)} onStart={(name) => { void send(startMessage(name)); close() }} />
          )}
        </Menu>
      )}
    </div>
  )
}
