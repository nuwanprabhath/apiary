import type { ApiaryApi } from '@shared/ipc/contract'
import type { TicketAction, TicketList, TicketRow, TicketSection } from '@shared/domain/residentTickets'
import { kindOf } from '../../../src/main/residents/kinds'
import type { FakeState } from './state'

type TicketsApi = Pick<ApiaryApi, 'residentTickets' | 'residentTicketAction'>

/** Numbers the shown rows as tka does: "<shown section>.<row>", backlogged rows none. */
function renumber(sections: TicketSection[]): TicketSection[] {
  let shown = 0
  return sections.map((s) => {
    if (s.rows.length > 0) shown += 1
    return { ...s, rows: s.rows.map((r, i) => ({ ...r, number: `${String(shown)}.${String(i + 1)}` })), backlogged: s.backlogged.map((r) => ({ ...r, number: null })) }
  })
}

function applyTo(section: TicketSection, a: TicketAction): TicketSection {
  const edit = (r: TicketRow): TicketRow => (r.iid !== a.iid ? r : a.kind === 'note' ? { ...r, note: a.text } : a.kind === 'clearNote' ? { ...r, note: null } : r)
  let rows = section.rows.map(edit)
  let backlogged = section.backlogged.map(edit)
  if (a.kind === 'backlog') {
    backlogged = [...backlogged, ...rows.filter((r) => r.iid === a.iid).map((r) => ({ ...r, backlog: true }))]
    rows = rows.filter((r) => r.iid !== a.iid)
  }
  if (a.kind === 'unbacklog') {
    rows = [...rows, ...backlogged.filter((r) => r.iid === a.iid).map((r) => ({ ...r, backlog: false }))]
    backlogged = backlogged.filter((r) => r.iid !== a.iid)
  }
  return { ...section, rows, backlogged }
}

/** Main's ticket calls over `state.residentTickets`: a kind without `tickets` refuses, as main does. */
export function residentTicketsApi(state: FakeState): TicketsApi {
  const require = (id: string): void => {
    const config = state.settings.residents.find((c) => c.id === id)
    if (config === undefined) throw new Error(`No resident ${id}`)
    if (kindOf(config.kind).tickets === undefined) throw new Error(`${config.name} keeps no ticket list`)
  }
  const current = (id: string): TicketList | null => {
    const list = state.residentTickets.get(id) ?? null
    return list === null || list.sections.length === 0 ? null : list
  }
  return {
    residentTickets: async (id) => {
      require(id)
      return current(id)
    },
    residentTicketAction: async (id, action) => {
      require(id)
      const list = current(id)
      if (list !== null) state.residentTickets.set(id, { sections: renumber(list.sections.map((s) => applyTo(s, action))) })
      return current(id)
    },
  }
}
