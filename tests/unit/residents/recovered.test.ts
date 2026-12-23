import { describe, expect, it } from 'vitest'
import { ToolRefusals } from '../../../src/main/residents/toolRefusals'

const result = (id: string, text: string, isError = false): unknown => ({ content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text }] }] })

describe('a refused call the resident puts right', () => {
  it('is marked when the same tool then works in the turn, and not by another tool, an earlier success or the next turn', () => {
    const t = new ToolRefusals()
    const use = (id: string, name: string): void => { t.used({ type: 'tool_use', id, name }) }
    use('0', 'read'); t.results(result('0', 'fine'), 1)
    use('1', 'send'); t.results(result('1', 'Unknown session id: a0c3ffac', true), 1)
    use('2', 'read'); t.results(result('2', 'no such line', true), 1)
    use('3', 'send'); t.results(result('3', 'Sent'), 1)
    expect(t.endTurn()).toEqual([
      { tool: 'send', text: 'Unknown session id: a0c3ffac', novel: true, recovered: true },
      { tool: 'read', text: 'no such line', novel: true, recovered: false },
    ])
    use('4', 'read'); t.results(result('4', 'fine'), 2)
    expect(t.endTurn()).toEqual([])
    expect(t.list()).toHaveLength(2)
  })
})
