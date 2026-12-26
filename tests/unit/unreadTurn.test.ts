import { describe, expect, it } from 'vitest'
import { UNREAD_TURN, UnreadTurn } from '../../src/main/chat/unreadTurn'

const ODD = { type: 'a_line_apiary_never_heard_of' }
const DONE = { type: 'result', subtype: 'success', is_error: false }
const turn = (lines: Record<string, unknown>[], result: Record<string, unknown> = DONE, busy = true) => {
  const unread = new UnreadTurn()
  for (const line of lines) unread.read(line, busy)
  return unread.take(result)
}

describe('a turn of lines Apiary cannot read', () => {
  it('says so, once', () => {
    const unread = new UnreadTurn()
    unread.read({ type: 'user', isReplay: true }, true)
    unread.read(ODD, true)
    expect(unread.take(DONE)?.blocks).toEqual([{ type: 'recap', text: UNREAD_TURN }])
    expect(unread.take(DONE)).toBeNull()
  })

  it('says nothing beside an answer, a command\'s output, or the reason it stopped', () => {
    expect(turn([ODD, { type: 'assistant' }])).toBeNull()
    expect(turn([ODD, { type: 'user' }])).toBeNull()
    expect(turn([ODD], { type: 'result', subtype: 'error_during_execution', is_error: true })).toBeNull()
  })

  it('says nothing of lines that are known to be no answer, or that came between turns', () => {
    expect(turn([{ type: 'tool_progress' }, { type: 'rate_limit_event' }, { type: 'system' }])).toBeNull()
    expect(turn([ODD], DONE, false)).toBeNull()
  })
})
