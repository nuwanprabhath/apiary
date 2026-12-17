import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { until } from '../helpers'
import { renderApp } from '../renderApp'
import { message, withRegent } from '../residentFixtures'
import { openScout, ticketRow, TICKETS } from '../ticketFixtures'
import { reviewUi } from './review'

const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')
const q = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)

const EVIDENCE = 'the sync endpoint still takes no lock, but the queue worker now checks for a running job before it starts one, so two syncs can no longer overlap in the same project (see queue/sync.ts and its test)'
const item = (n: string, iid: number, title: string, chips: string, facts: string, quote?: string): string => {
  const id = String(iid)
  const note = quote === undefined ? '' : `\n> code check: ${quote} (\`tka show ${id}\`)`
  return `**${n}** [#${id}](https://gitlab.example/p/-/issues/${id}) **${title}**\n${chips} · ${facts}${note}\n`
}

const DIGEST = [
  'Two things need you today.',
  '',
  '## 1. Top picks',
  '',
  item('1.1', 2598, 'Cover growth form is missing on the plot summary', '`assigned` `fix` `S`', 'weight 75 · active this week'),
  item('1.2', 2641, 'Voucher picker with an extremely long title that keeps going until it has to wrap onto a second line of the narrow pane', '`unassigned` `feature` `L` `assigned to you`', 'weight 60 · medium · filed by a lead'),
  '## 8. Probably fixed, consider closing',
  '',
  item('8.1', 2534, 'Do not allow multiple queue syncs at the same time', '`assigned` `fix` `M` `assigned to you`', 'weight 95 · active this week', `${EVIDENCE.slice(0, 150)}…`),
  item('8.2', 2530, 'Retry button does nothing', '`stale_others` `fix` `S`', 'weight 40', 'the handler was removed in 1.4 and the button now calls the new path…'),
  '… 10 more: `tka list --tier probably_fixed`',
].join('\n')

describe('a ticket digest in a resident chat', () => {
  it('sections, titles, chips and short quotes', async () => {
    await renderApp({}, (f) => { withRegent(f, { history: [message('assistant', DIGEST)] }) })
    await until(() => q('resident-badge-regent') !== null)
    await userEvent.click(q('resident-badge-regent')!)
    await until(() => popup()?.querySelector('blockquote') !== null && popup()?.querySelector('blockquote') !== undefined)
    await reviewUi('scout digest', { widths: [620, 1000], within: popup })
  })
})

describe('a ticket with a long reason in the Tickets tab', () => {
  const list = { sections: [{ ...TICKETS.sections[0]!, rows: [ticketRow(2534, { number: '1.1', title: 'Queue syncs overlap', why: ['weight 95', `code check: ${EVIDENCE}`] })] }] }
  const open = async (): Promise<void> => {
    await openScout(list)
    await userEvent.click(q('proactive-tab-tickets')!)
    await until(() => q('ticket-2534') !== null)
  }

  it('collapsed', async () => {
    await open()
    await reviewUi('scout ticket long why collapsed', { widths: [620, 1000], within: popup })
  })

  it('expanded', async () => {
    await open()
    await userEvent.click(q('ticket-2534')!.querySelector<HTMLElement>('.ticket-more')!)
    await reviewUi('scout ticket long why expanded', { widths: [620, 1000], within: popup })
  })
})
