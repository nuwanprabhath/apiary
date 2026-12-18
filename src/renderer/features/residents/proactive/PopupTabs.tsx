import { type JSX, type KeyboardEvent, type ReactNode, useState } from 'react'
import { InfoCard } from '../../../ui/InfoCard'
import { InfoIcon } from '../../../ui/icons/InfoIcon'
import { REGENT_KIND, type ResidentStatus } from '@shared/domain/residents'
import { createLocalStore } from '../../../state/createLocalStore'
import { openOfferCount, useProactive } from '../../../state/proactiveStore'
import { TicketsTab } from '../scout/TicketsTab'
import { ActivityTab } from './ActivityTab'
import { GoalsTab } from './GoalsTab'
import { OffersTab } from './OffersTab'

type TabId = 'chat' | 'offers' | 'goals' | 'activity' | 'tickets'
interface Tab { id: TabId; label: string; description: string }

const REGENT_TABS: readonly Tab[] = [
  { id: 'chat', label: 'Chat', description: 'Talk to Regent.' },
  { id: 'offers', label: 'Offers', description: 'Things Regent offers to do for you. Nothing happens until you choose.' },
  { id: 'goals', label: 'Goals', description: 'What you asked Regent to watch for, and how far each has got.' },
  { id: 'activity', label: 'Activity', description: 'What Regent did on its own, and what it held back.' },
]

const ticketTabs = (name: string): readonly Tab[] => [
  { id: 'chat', label: 'Chat', description: `Talk to ${name}.` },
  { id: 'tickets', label: 'Tickets', description: `${name}'s ranked tickets, with your own notes and backlog. Notes stay on this computer.` },
]

/** The tabs a resident's popup has: Regent's four, Chat and Tickets for a kind with a ticket list, none otherwise. */
function tabsFor(resident: Pick<ResidentStatus, 'kind' | 'name' | 'hasTickets'>): readonly Tab[] {
  if (resident.kind === REGENT_KIND) return REGENT_TABS
  return resident.hasTickets ? ticketTabs(resident.name) : []
}

/** Each resident's selected tab, kept for this window so closing and reopening its popup lands where it was. */
const selected = createLocalStore<ReadonlyMap<string, TabId>>(new Map())

function select(residentId: string, id: TabId): void {
  selected.set(new Map(selected.get()).set(residentId, id))
}

function stepTab(e: KeyboardEvent, residentId: string, tabs: readonly Tab[], index: number): void {
  const next = e.key === 'ArrowRight' ? index + 1 : e.key === 'ArrowLeft' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null
  if (next === null) return
  e.preventDefault()
  const target = tabs[(next + tabs.length) % tabs.length]
  if (target === undefined) return
  select(residentId, target.id)
  document.getElementById(`proactive-tab-${target.id}`)?.focus()
}

/**
 * The tabs above a resident's popup body: Regent's Chat, Offers, Goals and Activity, or Chat and
 * Tickets for a kind that keeps a ticket list (Scout). Any other resident has the chat alone. The
 * chat stays mounted behind the other tabs, so its scroll and draft survive a look away.
 */
export function PopupTabs({ resident, chat }: { resident: Pick<ResidentStatus, 'id' | 'kind' | 'name' | 'hasTickets' | 'refusals'>; chat: ReactNode }): JSX.Element {
  const stored = selected.useStore((m) => m.get(resident.id) ?? 'chat')
  const state = useProactive()
  // The card carries the resident it was opened for, so switching residents never shows a stale one.
  const [card, setCard] = useState<{ residentId: string; id: TabId; anchor: DOMRect } | null>(null)
  const tabs = tabsFor(resident)
  if (tabs.length === 0) return <>{chat}</>
  const tab = tabs.some((t) => t.id === stored) ? stored : 'chat'
  const { count } = openOfferCount(state)
  const showCard = (id: TabId, el: HTMLElement): void => { setCard({ residentId: resident.id, id, anchor: el.getBoundingClientRect() }) }
  return (
    <>
      <div className="proactive-tabs" role="tablist" aria-label={resident.name} data-testid="proactive-tabs">
        {tabs.map((t, i) => (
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
            onClick={() => { select(resident.id, t.id) }}
            aria-description={t.description}
            onKeyDown={(e) => { stepTab(e, resident.id, tabs, i) }}
            onMouseEnter={(e) => { showCard(t.id, e.currentTarget) }}
            onMouseLeave={() => { setCard(null) }}
            onFocus={(e) => { showCard(t.id, e.currentTarget) }}
            onBlur={() => { setCard(null) }}
          >
            {t.label}
            <InfoIcon className="info-icon" />
            {card?.id === t.id && card.residentId === resident.id && <InfoCard anchor={card.anchor} text={t.description} side="below" testId={`proactive-tab-info-${t.id}`} />}
            {t.id === 'offers' && count > 0 && <span className="proactive-tab-count" data-testid="proactive-offer-count">{count}</span>}
          </button>
        ))}
      </div>
      <div className="proactive-chat" role="tabpanel" id="proactive-panel-chat" aria-labelledby="proactive-tab-chat" hidden={tab !== 'chat'}>{chat}</div>
      {tab !== 'chat' && (
        <div className="proactive-panel" role="tabpanel" id={`proactive-panel-${tab}`} aria-labelledby={`proactive-tab-${tab}`}>
          {tab === 'offers' && <OffersTab state={state} />}
          {tab === 'goals' && <GoalsTab state={state} />}
          {tab === 'activity' && <ActivityTab state={state} refusals={resident.refusals} />}
          {tab === 'tickets' && <TicketsTab key={resident.id} residentId={resident.id} name={resident.name} />}
        </div>
      )}
    </>
  )
}
