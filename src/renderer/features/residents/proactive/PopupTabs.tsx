import { type JSX, type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { REGENT_KIND, type ResidentStatus } from '@shared/domain/residents'
import { createLocalStore } from '../../../state/createLocalStore'
import { openOfferCount, useProactive } from '../../../state/proactiveStore'
import { TicketsTab } from '../scout/TicketsTab'
import { ActivityTab } from './ActivityTab'
import { GoalsTab } from './GoalsTab'
import { OffersTab } from './OffersTab'
import { TabInfo } from './TabInfo'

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

/** Keeps the tab in front inside the row, which scrolls when its tabs do not fit, as the choice or the popup's width changes. */
function useTabInView(list: RefObject<HTMLDivElement | null>, tab: TabId): void {
  useLayoutEffect(() => {
    const row = list.current
    if (row === null) return
    const reveal = (): void => {
      const front = row.querySelector<HTMLElement>('[aria-selected="true"]')
      if (front === null) return
      const box = front.getBoundingClientRect()
      const view = row.getBoundingClientRect()
      if (box.left < view.left) row.scrollLeft -= view.left - box.left
      else if (box.right > view.right) row.scrollLeft += box.right - view.right
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => { observer.disconnect() }
  }, [list, tab])
}

/** How many of a tab's items wait for the person, and whether one of them matters enough to be coloured. */
function OfferCount({ count, needs }: { count: number; needs: boolean }): JSX.Element | null {
  if (count === 0) return null
  return <span className="proactive-tab-count" data-needs={needs} data-testid="proactive-offer-count">{count}</span>
}

function TabRow({ resident, tabs, tab, offers }: { resident: Pick<ResidentStatus, 'id' | 'name'>; tabs: readonly Tab[]; tab: TabId; offers: JSX.Element }): JSX.Element {
  const list = useRef<HTMLDivElement | null>(null)
  useTabInView(list, tab)
  const front = tabs.find((t) => t.id === tab)
  return (
    <div className="proactive-tab-bar">
      <div ref={list} className="proactive-tabs" role="tablist" aria-label={resident.name} data-testid="proactive-tabs">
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
          >
            {t.label}
            {t.id === 'offers' && offers}
          </button>
        ))}
      </div>
      {front !== undefined && <TabInfo key={`${resident.id}:${front.id}`} id={front.id} label={front.label} description={front.description} />}
    </div>
  )
}

/**
 * The tabs above a resident's popup body: Regent's Chat, Offers, Goals and Activity, or Chat and
 * Tickets for a kind that keeps a ticket list (Scout). Any other resident has the chat alone. The
 * chat stays mounted behind the other tabs, so its scroll and draft survive a look away. `notice`
 * (what still needs setting up) heads the page under the tabs, whichever is in front.
 */
export function PopupTabs({ resident, chat, notice }: { resident: Pick<ResidentStatus, 'id' | 'kind' | 'name' | 'hasTickets' | 'refusals'>; chat: ReactNode; notice: ReactNode }): JSX.Element {
  const stored = selected.useStore((m) => m.get(resident.id) ?? 'chat')
  const state = useProactive()
  const tabs = tabsFor(resident)
  if (tabs.length === 0) return <>{notice}{chat}</>
  const tab = tabs.some((t) => t.id === stored) ? stored : 'chat'
  const { count, top } = openOfferCount(state)
  return (
    <>
      <TabRow resident={resident} tabs={tabs} tab={tab} offers={<OfferCount count={count} needs={top !== 'minor'} />} />
      {notice}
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
