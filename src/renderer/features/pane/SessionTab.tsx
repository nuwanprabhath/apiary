import type { CSSProperties, JSX, ReactNode } from 'react'
import { accountById, hasSeveralAccounts, useAccounts, useSessionAccount } from '../../state/accountsStore'
import { sessionOfTabKey } from '../../state/sessionBusy'
import { CloseIcon } from '../../ui/icons'
import { MrRefText, mrRefPlainText } from '../../ui/mrRefText'
import { useLibraryState } from '../../state/libraryStateStore'
import { useMrStatuses } from '../../state/useMrStatuses'
import type { TabTransfer } from '@shared/types'
import { useSeveralProviders } from '../../state/providersStore'
import { ProviderBadge } from '../../ui/ProviderBadge'
import { useWorkspaceSelector } from '../workspace'
import { type SessionTabView, tabProvider } from './paneTypes'
import { TAB_MIME, TRANSFER_MIME, readTransfer } from './tabDrag'
import { tooltip } from '@shared/text'
import { agentText } from '@shared/providers'

const TAB_STATE = { running: 'running', waiting: 'waiting for you', background: 'background command running' } as const

interface Props {
  tab: SessionTabView
  columnId: string
  isActive: boolean
  isDragging: boolean
  dropBefore: boolean
  dropAfter: boolean
  /** Where a drop on this tab would insert, given which half of it the pointer is over. */
  insertionFor: (e: { currentTarget: HTMLElement; clientX: number }) => number
  activeRef: React.RefObject<HTMLDivElement | null>
  /** Registers (or, on null, forgets) this tab's `role="tab"` button for keyboard focus moves. */
  registerButton: (key: string, el: HTMLButtonElement | null) => void
  transferFor?: (key: string) => TabTransfer
  onDragStartTab: (key: string) => void
  onDragOverAt: (index: number) => void
  onDropTab: (key: string, toIndex: number, transfer: TabTransfer | null) => void
  onEndDrag: () => void
  onActivate: (key: string) => void
  onClose: (key: string) => void
  onTabDropped: (key: string, at: { x: number; y: number }) => void
  onOpenMenu: (key: string, at: { x: number; y: number }) => void
  /** The "Arrange" layout button, built by the strip (which owns the layout actions). */
  arrangeButton: ReactNode
}

/** One tab of the strip: the draggable wrapper, its label button, arrange and close. */
export function SessionTab(p: Props): JSX.Element {
  const { tab, columnId, isActive } = p
  const accounts = useAccounts()
  const sessionId = sessionOfTabKey(tab.key)
  const account = accountById(accounts, useSessionAccount(sessionId))
  const mrStatuses = useMrStatuses(sessionId, tab.label)
  const several = useSeveralProviders()
  const provider = useWorkspaceSelector((s) => tabProvider(s, tab.key))
  // What the tab shows, MR states and all, since a tab too narrow for its title ellipsizes it.
  const shown = mrRefPlainText(tab.label, mrStatuses)
  // With a badge the tab's name starts with its own, then says what it shows and is doing.
  const doing = tab.activity === 'idle' || tab.activity === 'stopped' ? [] : [TAB_STATE[tab.activity]]
  const name = several ? [agentText(provider).label, shown, ...doing].join(', ') : undefined
  const nudgedAt = useLibraryState().regentNudged[tab.key]
  const nudgedTime = nudgedAt === undefined ? '' : new Date(nudgedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const nudgeNote = nudgedAt === undefined ? '' : `\nRegent nudged · ${nudgedTime}`
  const hint = `${hasSeveralAccounts(accounts) && account !== null ? `${shown}\nAccount: ${account.label}` : shown}${nudgeNote}`
  return (
    <div
      ref={isActive ? p.activeRef : null}
      className="session-tab"
      data-testid="session-tab"
      style={nudgedAt === undefined ? undefined : { '--tab-nudge-letters': nudgedTime.length } as CSSProperties}
      data-own-context-menu
      data-active={isActive}
      data-activity={tab.activity}
      data-dragging={p.isDragging}
      data-drop-before={p.dropBefore}
      data-drop-after={p.dropAfter}
      draggable
      onDragStart={(e) => {
        p.onDragStartTab(tab.key)
        e.dataTransfer.effectAllowed = 'move'
        // A typed payload tells a tab from a folder, a pinned row or a text selection;
        // `text/plain` is there because Firefox refuses a drag with no standard payload.
        e.dataTransfer.setData(TAB_MIME, tab.key)
        e.dataTransfer.setData('text/plain', tab.key)
        if (p.transferFor !== undefined) e.dataTransfer.setData(TRANSFER_MIME, JSON.stringify(p.transferFor(tab.key)))
      }}
      onDragOver={(e) => {
        // Keyed off the payload type, not `dragKey`, which is set only in the originating strip.
        if (!e.dataTransfer.types.includes(TAB_MIME)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        p.onDragOverAt(p.insertionFor(e))
      }}
      onDrop={(e) => {
        const key = e.dataTransfer.getData(TAB_MIME)
        if (key === '') return
        e.preventDefault()
        // The strip behind is a drop target too; without this the coarser drop would win twice.
        e.stopPropagation()
        p.onDropTab(key, p.insertionFor(e), readTransfer(e.dataTransfer))
        p.onEndDrag()
      }}
      onDragEnd={(e) => {
        // Main decides from the release point: an HTML5 drag delivers no drop event to another window.
        if (e.dataTransfer.dropEffect === 'none' && !tab.isPending) {
          p.onTabDropped(tab.key, { x: e.screenX, y: e.screenY })
        }
        p.onEndDrag()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        p.onOpenMenu(tab.key, { x: e.clientX, y: e.clientY })
      }}
      // A middle click closes the tab, as in a browser; held down, it would start autoscroll on Linux and Windows.
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }}
      onAuxClick={(e) => {
        if (e.button !== 1) return
        e.preventDefault()
        p.onClose(tab.key)
      }}
    >
      <button
        ref={(el) => p.registerButton(tab.key, el)}
        className="session-tab-label"
        data-testid="session-tab-label"
        role="tab"
        id={`session-tab-${columnId}-${tab.key}`}
        aria-selected={isActive}
        aria-controls={isActive ? `session-tabpanel-${columnId}` : undefined}
        // Roving tabindex: only the active tab is a Tab stop.
        tabIndex={isActive ? 0 : -1}
        title={tooltip(hint)}
        aria-label={name}
        onClick={() => p.onActivate(tab.key)}
      >
        {tab.activity === 'running' && <span className="session-tab-ring" role="img" aria-label="running" />}
        {tab.activity === 'waiting' && <span className="status-dot" data-status="waiting" role="img" aria-label="waiting for you" />}
        {tab.activity === 'background' && <span className="status-dot" data-status="background" role="img" aria-label="background command running" />}
        {tab.isPending && tab.activity !== 'running' && tab.activity !== 'background' && <span className="live-dot" aria-label="running" />}
        {several && <ProviderBadge provider={provider} />}
        <span className="session-tab-text"><MrRefText text={tab.label} statuses={mrStatuses} /></span>
        {nudgedAt !== undefined && (
          <span className="session-tab-nudge" data-testid="tab-regent-nudged" role="img" aria-label={`Regent nudged · ${nudgedTime}`}>
            {nudgedTime}
          </span>
        )}
      </button>
      {p.arrangeButton}
      <button
        className="session-tab-close"
        data-testid="session-tab-close"
        title="Close session"
        aria-label="Close session"
        onClick={() => p.onClose(tab.key)}
      >
        <CloseIcon />
      </button>
    </div>
  )
}
