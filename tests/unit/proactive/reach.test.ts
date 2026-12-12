import { describe, expect, it } from 'vitest'
import { ReachLimiter, SLACK_GAP_MS } from '../../../src/main/proactive/reach'

describe('ReachLimiter refund', () => {
  it('a post taken back does not hold up the next one', () => {
    const l = new ReachLimiter(() => 1000)
    expect(l.admit('slack', 'important', 'offer')).toBe('send')
    l.refund()
    expect(l.admit('slack', 'important', 'offer')).toBe('send')
  })
})

describe('ReachLimiter', () => {
  it('sends the first non-urgent Slack offer, batches the next within 30 minutes', () => {
    let t = 1000
    const l = new ReachLimiter(() => t)
    expect(l.admit('slack', 'important', 'offer')).toBe('send')
    t += 60_000
    expect(l.admit('slack', 'important', 'offer')).toBe('batch')
    t += SLACK_GAP_MS
    expect(l.admit('slack', 'important', 'offer')).toBe('send')
  })
  it('urgent and briefs always send; in-app is never limited', () => {
    const l = new ReachLimiter(() => 1000)
    l.admit('slack', 'important', 'offer')
    expect(l.admit('slack', 'urgent', 'offer')).toBe('send')
    expect(l.admit('slack', 'minor', 'brief')).toBe('send')
    expect(l.admit('inApp', 'important', 'offer')).toBe('send')
  })
  it('drains the queue in order once the gap has passed', () => {
    let t = 0
    const l = new ReachLimiter(() => t)
    l.admit('slack', 'important', 'offer')
    l.queue('a')
    l.queue('b')
    l.queue('a')
    t = SLACK_GAP_MS - 1
    expect(l.drain()).toEqual([])
    t = SLACK_GAP_MS
    expect(l.drain()).toEqual(['a', 'b'])
    expect(l.drain()).toEqual([])
  })
})
