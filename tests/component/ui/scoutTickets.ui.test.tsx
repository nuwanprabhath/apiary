import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { until } from '../helpers'
import { openScout, ticketRow, TICKETS } from '../ticketFixtures'
import { reviewUi } from './review'

const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')
const q = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)

const LONG = {
  sections: [
    {
      ...TICKETS.sections[0]!,
      rows: [
        ticketRow(2368, { number: '1.1', title: 'Export of a whole survey with every attached photo fails on sites with more than four thousand plots', why: ['weight 90', 'a lead filed it', 'judged ready, size S', 'in the next release'], note: 'Ask Sam whether the photo export can stream instead of loading every image in memory first; he wrote the old one.' }),
        ...TICKETS.sections[0]!.rows.slice(1),
      ],
    },
    TICKETS.sections[1]!,
  ],
}

async function openTickets(list = LONG): Promise<void> {
  await openScout(list)
  await userEvent.click(q('proactive-tab-tickets')!)
  await until(() => q('tickets-tab') !== null || q('tickets-empty') !== null)
}

describe("Scout's Tickets tab", () => {
  it('sections with notes, long text and a backlogged row shown', async () => {
    await openTickets()
    await userEvent.click(q('ticket-backlog-switch-data-loss')!)
    await until(() => q('ticket-1200') !== null)
    await reviewUi('scout tickets tab', { widths: [620, 1000], within: popup })
  })

  it('search active, finding a backlogged ticket by its note', async () => {
    await openTickets()
    await userEvent.fill(q('tickets-search')!, 'vendor')
    await until(() => q('ticket-1500') === null && q('ticket-1200') !== null)
    await reviewUi('scout tickets search', { widths: [620, 1000], within: popup })
  })

  it('one section folded', async () => {
    await openTickets()
    await userEvent.click(q('ticket-section-toggle-picks')!)
    await until(() => q('ticket-2368') === null)
    await reviewUi('scout tickets folded section', { widths: [620, 1000], within: popup })
  })

  it('editing a note', async () => {
    await openTickets()
    await userEvent.click(q('ticket-note-edit-2400')!)
    await until(() => q('ticket-note-input') !== null)
    await reviewUi('scout tickets note editing', { widths: [620, 1000], within: popup })
  })

  it('no list yet', async () => {
    await openScout(null)
    await userEvent.click(q('proactive-tab-tickets')!)
    await until(() => q('tickets-empty') !== null)
    await reviewUi('scout tickets empty', { widths: [620, 1000], within: popup })
  })
})
