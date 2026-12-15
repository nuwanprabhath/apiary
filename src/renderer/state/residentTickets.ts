import type { TicketAction, TicketList } from '@shared/domain/residentTickets'

/** Returned policy: the Tickets tab shows a failure inline, where the list would be. */
export function loadResidentTickets(residentId: string): Promise<TicketList | null> {
  return window.apiary.residentTickets(residentId)
}

/** Returned policy: the row shows main's refusal inline; the answer is the list after the change. */
export function residentTicketAction(residentId: string, action: TicketAction): Promise<TicketList | null> {
  return window.apiary.residentTicketAction(residentId, action)
}
