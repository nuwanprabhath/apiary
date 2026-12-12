import { describe, expect, it } from 'vitest'
import { awayCardEmpty, awayCardText } from '../../../src/main/proactive/awayCard'

describe('awayCardText', () => {
  it('lists at most 5 items a section with "and N more", and skips empty sections', () => {
    const text = awayCardText({ done: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], waiting: [], held: ['x'] })
    expect(text).toContain('Done for you:')
    expect(text).toContain('- e')
    expect(text).not.toContain('- f')
    expect(text).toContain('- and 2 more')
    expect(text).not.toContain('Waiting for you')
    expect(text).toContain('Held until you came back:\n- x')
  })

  it('says nothing happened when every section is empty', () => {
    const empty = { done: [], waiting: [], held: [] }
    expect(awayCardEmpty(empty)).toBe(true)
    expect(awayCardText(empty)).toBe('Nothing happened while you were away.')
  })

  it('shows exactly 5 items without a "more" line', () => {
    const text = awayCardText({ done: [], waiting: ['1', '2', '3', '4', '5'], held: [] })
    expect(text).toContain('- 5')
    expect(text).not.toContain('more')
  })
})
