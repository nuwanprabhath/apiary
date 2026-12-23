import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { TicketList } from '@shared/domain/residentTickets'
import { until } from './helpers'
import { renderApp } from './renderApp'
import { withMrDesk, withRegent, withScout } from './residentFixtures'
import { openScout, scoutId, ticketRow, TICKETS } from './ticketFixtures'
import type { FakeApiary } from './fakeApiary'

const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')
const q = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.querySelector<T>(`[data-testid="${id}"]`)
const shownIids = (): string[] => [...document.querySelectorAll('[data-testid^="ticket-"][data-backlog]')].map((el) => el.getAttribute('data-testid')!.slice('ticket-'.length))

async function openTickets(list: TicketList | null): Promise<FakeApiary> {
  const fake = await openScout(list)
  await userEvent.click(q('proactive-tab-tickets')!)
  return fake
}

describe("Scout's Tickets tab", () => {
  it('Scout has Chat and Tickets, each with its description; the MR desk has no tabs', async () => {
    await openScout(TICKETS, (f) => { withMrDesk(f) })
    expect([...popup()!.querySelectorAll('[role="tab"]')].map((t) => [t.textContent, t.getAttribute('aria-description')])).toEqual([
      ['Chat', 'Talk to Scout.'],
      ['Tickets', "Scout's ranked tickets, with your own notes and backlog. Notes stay on this computer."],
    ])
    await userEvent.click(q('resident-popup-close')!)
    await until(() => popup() === null)
    await userEvent.click(q('resident-badge-mr-desk')!)
    await until(() => popup() !== null)
    expect(popup()!.querySelector('[role="tab"]')).toBeNull()
  })

  it("each resident remembers its own tab: Chat chosen in Regent leaves Scout's Tickets", async () => {
    const { fake } = await renderApp({}, (f) => { withRegent(f); withScout(f); f.state.residentTickets.set(scoutId(f), structuredClone(TICKETS)) })
    const scout = `resident-badge-${scoutId(fake)}`
    const regent = `resident-badge-${fake.state.settings.residents[0]!.id}`
    const reopen = async (badge: string): Promise<void> => {
      if (popup() !== null) await userEvent.click(q('resident-popup-close')!)
      await until(() => popup() === null && q(badge) !== null)
      await userEvent.click(q(badge)!)
      await until(() => q('proactive-tab-chat') !== null)
    }
    await reopen(scout)
    await userEvent.click(q('proactive-tab-tickets')!)
    await reopen(regent)
    await userEvent.click(q('proactive-tab-offers')!)
    await userEvent.click(q('proactive-tab-chat')!)
    await reopen(scout)
    await until(() => q('proactive-tab-tickets')?.getAttribute('aria-selected') === 'true')
    expect(q('proactive-tab-chat')!.getAttribute('aria-selected')).toBe('false')
  })

  it('lists sections with their counts, and each row\'s facts and reasons as one line of text', async () => {
    await openTickets(TICKETS)
    await until(() => q('ticket-section-count-picks') !== null)
    expect([...document.querySelectorAll('.ticket-section-title')].map((h) => h.firstChild?.textContent)).toEqual(['Top picks', 'Data-loss bugs'])
    expect([q('ticket-section-count-picks')!.textContent, q('ticket-section-count-data-loss')!.textContent]).toEqual(['2', '1'])
    expect(shownIids()).toEqual(['2368', '2400', '1500'])
    expect(q('ticket-2368')!.querySelector('.ticket-meta')?.textContent).toBe('unassigned · fix · S · ready')
    expect(q('ticket-backlog-2368')!.getAttribute('aria-label')).toBe('Move to backlog')
  })

  it('#iid opens the ticket page through the reference-link path; without a url it is plain text', async () => {
    const fake = await openTickets(TICKETS)
    await until(() => q('ticket-link-2368') !== null)
    expect(q('ticket-link-2400')).toBeNull()
    expect(q('ticket-2400')!.querySelector('.ticket-iid')?.textContent).toBe('#2400')
    await userEvent.click(q('ticket-link-2368')!)
    await until(() => fake.callsTo('openTerminalLink').length === 1)
    expect(fake.callsTo('openTerminalLink')).toEqual([['https://gitlab.example/group/project/-/issues/2368']])
  })

  it('the refresh button reads the list again, and is off while it reads', async () => {
    const fake = await openTickets(TICKETS)
    await until(() => q<HTMLButtonElement>('tickets-refresh')?.disabled === false)
    let release = (): void => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    fake.override('residentTickets', async () => { await held; return { sections: [TICKETS.sections[1]!] } })
    await userEvent.click(q('tickets-refresh')!)
    await until(() => q<HTMLButtonElement>('tickets-refresh')!.disabled)
    release()
    await until(() => shownIids().join() === '1500')
    expect(q<HTMLButtonElement>('tickets-refresh')!.disabled).toBe(false)
  })

  it('shows an empty state when the list is null', async () => {
    await openTickets(null)
    await until(() => q('tickets-empty') !== null)
    expect(q('tickets-empty')!.textContent).toBe('Scout has no ticket list yet. It makes one on its next cycle.')
  })

  it('search by number, with or without #, and by note text finds a backlogged ticket, tagged', async () => {
    await openTickets(TICKETS)
    await until(() => q('tickets-search') !== null)
    expect(document.activeElement).not.toBe(q('tickets-search'))
    await userEvent.fill(q('tickets-search')!, '2368')
    await until(() => shownIids().join() === '2368')
    await userEvent.fill(q('tickets-search')!, '#2368')
    await until(() => shownIids().join() === '2368')
    await userEvent.fill(q('tickets-search')!, 'VENDOR fix')
    await until(() => shownIids().join() === '1200')
    expect(q('ticket-1200')!.querySelector('.ticket-meta')?.textContent).toBe('Backlog · unassigned · fix · S · ready')
    expect(q('ticket-backlog-1200')!.getAttribute('aria-label')).toBe('Back to the list')
  })

  it('Backlog in the toolbar counts the backlogged tickets, shows and hides them in every section, and is remembered', async () => {
    await openTickets({ sections: [{ ...TICKETS.sections[0]!, backlogged: [ticketRow(1300, { backlog: true })] }, TICKETS.sections[1]!] })
    const toggle = (): HTMLElement | null => q('tickets-backlog-toggle')
    await until(() => toggle()?.textContent === 'Backlog2')
    expect(toggle()!.getAttribute('aria-pressed')).toBe('false')
    await userEvent.click(toggle()!)
    await until(() => shownIids().join() === '2368,2400,1300,1500,1200')
    await userEvent.click(q('proactive-tab-chat')!)
    await userEvent.click(q('proactive-tab-tickets')!)
    await until(() => shownIids().includes('1200'))
    expect(toggle()!.getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(toggle()!)
    await until(() => shownIids().join() === '2368,2400,1500')
  })

  it('a list with nothing in the backlog has no Backlog toggle', async () => {
    await openTickets({ sections: [TICKETS.sections[0]!] })
    await until(() => q('ticket-2368') !== null)
    expect(q('tickets-backlog-toggle')).toBeNull()
  })

  it('a row keeps to one line each for title and facts, its full text in tooltips, until its title opens it', async () => {
    const title = 'Export of a whole survey with every attached photo fails on sites with more than four thousand plots'
    await openTickets({ sections: [{ ...TICKETS.sections[0]!, rows: [ticketRow(7, { title, why: ['weight 90', `code check: ${'the lock is gone '.repeat(20)}`] })] }] })
    await until(() => q('ticket-title-7') !== null)
    const head = q('ticket-title-7')!
    const line = head.getBoundingClientRect().height
    expect(line).toBeLessThan(24)
    expect(head.title).toBe(title)
    expect(q('ticket-7')!.querySelector<HTMLElement>('.ticket-meta')!.title).toContain('weight 90 · code check')
    head.focus()
    await userEvent.keyboard('{Enter}')
    await until(() => head.getAttribute('aria-expanded') === 'true')
    expect(head.getBoundingClientRect().height).toBeGreaterThan(line * 1.5)
    expect([...q('ticket-7')!.querySelectorAll('.ticket-reasons li')].map((l) => l.textContent.slice(0, 11))).toEqual(['weight 90', 'code check:'])
    await userEvent.click(head)
    await until(() => q('ticket-7')!.querySelector('.ticket-reasons') === null)
  })

  it('Move to backlog always shows; the note pencil shows on hover or keyboard focus and moves nothing', async () => {
    await openTickets(TICKETS)
    await until(() => q('ticket-2400') !== null)
    const opacity = (id: string): string => getComputedStyle(q(id)!).opacity
    const where = (): DOMRect => q('ticket-2400')!.querySelector('.ticket-meta')!.getBoundingClientRect()
    await userEvent.hover(q('tickets-search')!)
    expect([opacity('ticket-backlog-2400'), opacity('ticket-note-edit-2400')]).toEqual(['1', '0'])
    const before = where().toJSON() as unknown
    await userEvent.hover(q('ticket-2400')!)
    await until(() => opacity('ticket-note-edit-2400') === '1')
    expect(where().toJSON()).toEqual(before)
    await userEvent.hover(q('tickets-search')!)
    await until(() => opacity('ticket-note-edit-2400') === '0')
    q('ticket-title-2400')!.focus()
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(q('ticket-note-edit-2400'))
    expect(opacity('ticket-note-edit-2400')).toBe('1')
  })

  it('backlog calls the action; the returned list has the row gone and the next moved up', async () => {
    const fake = await openTickets(TICKETS)
    await until(() => q('ticket-backlog-2368') !== null)
    await userEvent.click(q('ticket-backlog-2368')!)
    await until(() => shownIids().join() === '2400,1500')
    expect(fake.callsTo('residentTicketAction').map((a) => a[1])).toEqual([{ iid: 2368, kind: 'backlog' }])
  })

  it('a row shows no list number, which tka resolves from its last listing, only the #iid', async () => {
    await openTickets(TICKETS)
    await until(() => q('ticket-2400') !== null)
    for (const iid of shownIids()) {
      const head = q(`ticket-${iid}`)!.querySelector('.ticket-row-head')!
      expect(head.querySelector('.ticket-number')).toBeNull()
      expect(head.textContent).toMatch(new RegExp(`^#${iid}`))
    }
  })

  it('a note saves when the field loses focus', async () => {
    const fake = await openTickets(TICKETS)
    await until(() => q('ticket-note-edit-1500') !== null)
    await userEvent.click(q('ticket-note-edit-1500')!)
    await userEvent.keyboard('check the logs')
    await userEvent.click(q('tickets-search')!)
    await until(() => q('ticket-note-1500')?.textContent === 'check the logs')
    expect(fake.callsTo('residentTicketAction').map((a) => a[1])).toEqual([{ iid: 1500, kind: 'note', text: 'check the logs' }])
  })

  it('a note: the pencil opens it, Enter saves, Escape cancels, empty clears', async () => {
    const fake = await openTickets(TICKETS)
    const actions = (): unknown[] => fake.callsTo('residentTicketAction').map((a) => a[1])
    await until(() => q('ticket-note-edit-2400') !== null)
    await userEvent.click(q('ticket-note-edit-2400')!)
    expect(document.activeElement).toBe(q('ticket-note-input'))
    await userEvent.keyboard('ask Sam first{Enter}')
    await until(() => q('ticket-note-2400')?.textContent === 'ask Sam first')
    await userEvent.click(q('ticket-note-edit-2400')!)
    await userEvent.keyboard(' later{Escape}')
    await until(() => q('ticket-note-input') === null)
    expect(q('ticket-note-2400')!.textContent).toBe('ask Sam first')
    await userEvent.click(q('ticket-note-edit-2400')!)
    await userEvent.fill(q('ticket-note-input')!, '')
    await userEvent.keyboard('{Enter}')
    await until(() => q('ticket-note-2400') === null)
    expect(actions()).toEqual([{ iid: 2400, kind: 'note', text: 'ask Sam first' }, { iid: 2400, kind: 'clearNote' }])
  })

  describe('folding a section', () => {
    const toggle = (id: string): HTMLElement => q(`ticket-section-toggle-${id}`)!

    it('a folded section hides its rows and keeps its count', async () => {
      await openTickets(TICKETS)
      await until(() => q('ticket-section-count-picks') !== null)
      expect(toggle('picks').getAttribute('aria-expanded')).toBe('true')
      await userEvent.click(toggle('picks'))
      await until(() => q('ticket-2368') === null)
      expect(toggle('picks').getAttribute('aria-expanded')).toBe('false')
      expect(q('ticket-section-count-picks')!.textContent).toBe('2')
      expect(q('ticket-1500')).not.toBeNull()
    })

    it('the fold survives a remount', async () => {
      await openTickets(TICKETS)
      await until(() => q('ticket-section-count-picks') !== null)
      await userEvent.click(toggle('picks'))
      await until(() => q('ticket-2368') === null)
      await userEvent.click(q('proactive-tab-chat')!)
      await until(() => q('tickets-search') === null)
      await userEvent.click(q('proactive-tab-tickets')!)
      await until(() => q('ticket-section-count-picks') !== null)
      expect(q('ticket-2368')).toBeNull()
      expect(toggle('picks').getAttribute('aria-expanded')).toBe('false')
    })

    it('search shows matches inside a folded section', async () => {
      await openTickets(TICKETS)
      await until(() => q('ticket-section-count-picks') !== null)
      await userEvent.click(toggle('picks'))
      await until(() => q('ticket-2368') === null)
      await userEvent.fill(q('tickets-search')!, '2368')
      await until(() => q('ticket-2368') !== null)
      // The toggle says what a screen reader would find under it: the matches are shown.
      expect(toggle('picks').getAttribute('aria-expanded')).toBe('true')
      await userEvent.fill(q('tickets-search')!, '')
      await until(() => q('ticket-2368') === null)
      expect(toggle('picks').getAttribute('aria-expanded')).toBe('false')
    })
  })
})
