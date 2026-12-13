import { describe, expect, it } from 'vitest'
import { stricter, TurnOrigins } from '../../../src/main/residents/turnOrigins'

describe('the origin a turn carries while earlier lines are unanswered', () => {
  it('a queued note or cycle line keeps a person\'s next turn at that origin until it is answered', () => {
    const o = new TurnOrigins()
    expect(o.written('note')).toBe('note')
    expect(o.written('user')).toBe('note')
    o.answered()
    expect(o.written('slack')).toBe('slack')
    const c = new TurnOrigins()
    c.written('cycle')
    expect(c.written('slack')).toBe('cycle')
  })

  it('a queued proactive line outranks a note, and a note outranks a person', () => {
    const o = new TurnOrigins()
    o.written('note')
    expect(o.written('proactive')).toBe('proactive')
    expect(o.written('note')).toBe('proactive')
    o.answered()
    o.answered()
    expect(o.written('user')).toBe('note')
  })

  it('ranks proactive over note, cycle and own, and those over slack and user', () => {
    expect(stricter('user', 'note')).toBe('note')
    expect(stricter('cycle', 'slack')).toBe('cycle')
    expect(stricter('own', 'proactive')).toBe('proactive')
    expect(stricter('note', 'cycle')).toBe('note')
    expect(stricter('slack', 'user')).toBe('slack')
  })
})
