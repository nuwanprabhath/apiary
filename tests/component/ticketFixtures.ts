import type { TicketList, TicketRow } from '@shared/domain/residentTickets'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { withScout } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'

export const ticketRow = (iid: number, over: Partial<TicketRow> = {}): TicketRow => ({
  number: null, iid, title: `Ticket ${String(iid)}`, url: null, pool: 'unassigned', type: 'fix', size: 'S', why: ['ready'], note: null, backlog: false, ...over,
})

/** Two sections as `tka list --json` answers them: three ranked rows and one backlogged ticket with a note. */
export const TICKETS: TicketList = {
  sections: [
    { id: 'picks', title: 'Top picks', rows: [ticketRow(2368, { number: '1.1', title: 'Export fails on big sites', url: 'https://gitlab.example/group/project/-/issues/2368' }), ticketRow(2400, { number: '1.2', title: 'Map tiles flicker' })], backlogged: [] },
    { id: 'data-loss', title: 'Data-loss bugs', rows: [ticketRow(1500, { number: '2.1', title: 'Drafts vanish offline' })], backlogged: [ticketRow(1200, { backlog: true, note: 'waiting on the vendor fix' })] },
  ],
}

export const scoutId = (f: FakeApiary): string => f.state.settings.residents.find((c) => c.kind === 'scout')!.id

/** Opens Scout's popup with `list` as its tickets (none when null); `arrange` adds more to the fake first. */
export async function openScout(list: TicketList | null, arrange: (f: FakeApiary) => void = () => {}): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => {
    withScout(f)
    arrange(f)
    if (list !== null) f.state.residentTickets.set(scoutId(f), structuredClone(list))
  })
  const badge = `[data-testid="resident-badge-${scoutId(fake)}"]`
  await until(() => document.querySelector(badge) !== null)
  await userEvent.click(document.querySelector<HTMLElement>(badge)!)
  await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
  return fake
}
