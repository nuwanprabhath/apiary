import { describe, expect, it } from 'vitest'
import { stricter, TurnOrigins } from '../../../src/main/residents/turnOrigins'

describe('the origin a turn carries while earlier lines are unanswered', () => {
  it('a line is answered by the first result after its replay; a result with no replay answers nothing', () => {
    const o = new TurnOrigins()
    o.written('proactive', '[Proactive signals] wake')
    o.answered()
    expect(o.written('user', 'hello')).toBe('proactive')
    o.replayed('[Proactive signals] wake')
    o.answered()
    o.replayed('hello')
    o.answered()
    expect(o.written('user', 'again')).toBe('user')
  })

  it('folded lines: both replays, then one result answers both', () => {
    const o = new TurnOrigins()
    o.written('user', 'go')
    o.written('proactive', 'wake 1')
    o.written('proactive', 'wake 2')
    o.replayed('go')
    o.replayed('wake 1')
    o.replayed('wake 2')
    o.answered()
    expect(o.written('user', 'hello')).toBe('user')
  })

  it('a replay of text never written, or written once and replayed twice, answers nothing more', () => {
    const o = new TurnOrigins()
    o.written('proactive', 'wake')
    o.replayed('something else')
    o.answered()
    expect(o.written('user', 'wake')).toBe('proactive')
    o.replayed('wake')
    o.answered()
    // The person's own `wake` is still waiting for its replay, and the proactive one went first.
    expect(o.written('user', 'next')).toBe('user')
  })

  it('a queued note or cycle line keeps a person\'s next turn at that origin until it is answered', () => {
    const o = new TurnOrigins()
    expect(o.written('note', 'n')).toBe('note')
    expect(o.written('user', 'u')).toBe('note')
    o.replayed('n')
    o.answered()
    expect(o.written('slack', 's')).toBe('slack')
    const c = new TurnOrigins()
    c.written('cycle', 'c')
    expect(c.written('slack', 's')).toBe('cycle')
  })

  it('a line never written (claude could not start) is dropped, and a lost process clears every line', () => {
    const o = new TurnOrigins()
    o.written('proactive', 'wake')
    o.unwritten('wake')
    expect(o.written('user', 'hello')).toBe('user')
    o.written('proactive', 'wake')
    o.lost()
    expect(o.written('user', 'hello')).toBe('user')
  })

  it('ranks proactive over note, cycle and own, and those over slack and user', () => {
    expect(stricter('user', 'note')).toBe('note')
    expect(stricter('cycle', 'slack')).toBe('cycle')
    expect(stricter('own', 'proactive')).toBe('proactive')
    expect(stricter('note', 'cycle')).toBe('note')
    expect(stricter('slack', 'user')).toBe('slack')
  })
})
