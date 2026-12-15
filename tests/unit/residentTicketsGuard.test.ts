import { describe, expect, it } from 'vitest'
import { isTicketAction, isTicketList } from '@shared/domain/residentTickets'

/** `tka list --json` with a note on #2, #1 backlogged and a data-loss bug (the shape `report.list_data` writes; tka's `test_list_json_shape`). */
const SAMPLE = `{
 "sections": [
  {
   "id": "picks",
   "title": "Top picks",
   "rows": [
    {"number": "1.1", "iid": 2, "title": "Ticket 2", "url": "https://gitlab.example/group/project/-/issues/2",
     "pool": "unassigned", "type": "fix", "size": "S", "why": ["weight 10", "ready"], "note": "waiting on a fix", "backlog": false}
   ],
   "backlogged": [
    {"number": null, "iid": 1, "title": "Ticket 1", "url": "https://gitlab.example/group/project/-/issues/1",
     "pool": "unassigned", "type": "fix", "size": "S", "why": ["weight 90"], "note": null, "backlog": true}
   ]
  },
  {
   "id": "data-loss",
   "title": "Data-loss bugs",
   "rows": [
    {"number": "2.1", "iid": 3, "title": "Ticket 3", "url": null, "pool": null, "type": null, "size": null, "why": [], "note": null, "backlog": false}
   ],
   "backlogged": []
  }
 ]
}`

const row = { number: '1.1', iid: 2, title: 't', url: null, pool: null, type: null, size: null, why: [], note: null, backlog: false }
const list = (r: unknown): unknown => ({ sections: [{ id: 'picks', title: 'Top picks', rows: [r], backlogged: [] }] })

describe('isTicketList', () => {
  it("accepts tka's list", () => {
    expect(isTicketList(JSON.parse(SAMPLE))).toBe(true)
    expect(isTicketList({ sections: [] })).toBe(true)
  })

  it('refuses bad shapes', () => {
    expect(isTicketList(null)).toBe(false)
    expect(isTicketList({})).toBe(false)
    expect(isTicketList({ sections: [{ id: 'picks', title: 'x', rows: [] }] })).toBe(false)
    expect(isTicketList(list({ ...row, iid: '2' }))).toBe(false)
    expect(isTicketList(list({ ...row, iid: 0 }))).toBe(false)
    expect(isTicketList(list({ ...row, why: [1] }))).toBe(false)
    expect(isTicketList(list({ ...row, backlog: 'no' }))).toBe(false)
    const { note: _note, ...noNote } = row
    expect(isTicketList(list(noNote))).toBe(false)
  })
})

describe('isTicketAction', () => {
  it('accepts each kind', () => {
    expect(isTicketAction({ iid: 1, kind: 'note', text: 'a' })).toBe(true)
    expect(isTicketAction({ iid: 1, kind: 'note', text: 'x'.repeat(2000) })).toBe(true)
    for (const kind of ['clearNote', 'backlog', 'unbacklog']) expect(isTicketAction({ iid: 1_000_000_000, kind })).toBe(true)
  })

  it('refuses a bad iid, kind or note', () => {
    expect(isTicketAction({ iid: 0, kind: 'backlog' })).toBe(false)
    expect(isTicketAction({ iid: 1.5, kind: 'backlog' })).toBe(false)
    expect(isTicketAction({ iid: 1_000_000_001, kind: 'backlog' })).toBe(false)
    expect(isTicketAction({ iid: 1, kind: 'erase' })).toBe(false)
    expect(isTicketAction({ iid: 1, kind: 'note', text: '' })).toBe(false)
    expect(isTicketAction({ iid: 1, kind: 'note', text: '  \n\t ' })).toBe(false)
    expect(isTicketAction({ iid: 1, kind: 'note', text: 'x'.repeat(2001) })).toBe(false)
    expect(isTicketAction({ iid: 1, kind: 'note', text: 'a\u0000b' })).toBe(false)
    expect(isTicketAction({ iid: 1, kind: 'note' })).toBe(false)
  })
})
