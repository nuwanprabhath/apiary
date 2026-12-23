import type { TicketRow } from '@shared/domain/residentTickets'

/** What a ticket is, in the order it is read: its place in the backlog, pool, type and size, whichever tka knows. */
export function ticketFacts(row: TicketRow): string[] {
  return [row.backlog ? 'Backlog' : null, row.pool, row.type, row.size].filter((t): t is string => t !== null && t !== '')
}
