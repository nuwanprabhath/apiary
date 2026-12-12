import type { JSX, KeyboardEvent, ReactNode } from 'react'
import { REGENT_KIND } from '@shared/domain/residents'
import { createLocalStore } from '../../../state/createLocalStore'
import { openOfferCount, useProactive } from '../../../state/proactiveStore'
import { ActivityTab } from './ActivityTab'
import { GoalsTab } from './GoalsTab'
import { OffersTab } from './OffersTab'

type TabId = 'chat' | 'offers' | 'goals' | 'activity'
const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'chat', label: 'Chat' }, { id: 'offers', label: 'Offers' }, { id: 'goals', label: 'Goals' }, { id: 'activity', label: 'Activity' },
]

/** The selected tab, kept for this window so closing and reopening the popup lands where it was. */
const selected = createLocalStore<TabId>('chat')

function stepTab(e: KeyboardEvent, index: number): void {
  const next = e.key === 'ArrowRight' ? index + 1 : e.key === 'ArrowLeft' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null
  if (next === null) return
  e.preventDefault()
  const target = TABS[(next + TABS.length) % TABS.length]
  if (target === undefined) return
  selected.set(target.id)
  document.getElementById(`proactive-tab-${target.id}`)?.focus()
}

/**
 * Regent's popup: Chat, Offers, Goals and Activity above the body. Any other resident has the chat
 * alone. The chat stays mounted behind the other tabs, so its scroll and draft survive a look away.
 */
export function PopupTabs({ kindId, chat }: { kindId: string; chat: ReactNode }): JSX.Element {
  const tab = selected.useStore()
  const state = useProactive()
  if (kindId !== REGENT_KIND) return <>{chat}</>
  const { count } = openOfferCount(state)
  return (
    <>
      <div className="proactive-tabs" role="tablist" aria-label="Regent" data-testid="proactive-tabs">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            id={`proactive-tab-${t.id}`}
            type="button"
            role="tab"
            className="proactive-tab"
            aria-selected={tab === t.id}
            aria-controls={`proactive-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            data-testid={`proactive-tab-${t.id}`}
            onClick={() => { selected.set(t.id) }}
            onKeyDown={(e) => { stepTab(e, i) }}
          >
            {t.label}
            {t.id === 'offers' && count > 0 && <span className="proactive-tab-count" data-testid="proactive-offer-count">{count}</span>}
          </button>
        ))}
      </div>
      <div className="proactive-chat" role="tabpanel" id="proactive-panel-chat" aria-labelledby="proactive-tab-chat" hidden={tab !== 'chat'}>{chat}</div>
      {tab !== 'chat' && (
        <div className="proactive-panel" role="tabpanel" id={`proactive-panel-${tab}`} aria-labelledby={`proactive-tab-${tab}`}>
          {tab === 'offers' && <OffersTab state={state} />}
          {tab === 'goals' && <GoalsTab state={state} />}
          {tab === 'activity' && <ActivityTab state={state} />}
        </div>
      )}
    </>
  )
}
