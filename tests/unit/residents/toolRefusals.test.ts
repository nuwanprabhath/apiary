import { describe, expect, it } from 'vitest'
import { isPlainExit, RefusalTally, REFUSALS_SHOWN, refusalReason, toolErrorsIn } from '../../../src/main/residents/toolRefusals'

describe('refused tool calls', () => {
  it('reads one kind per wording: the first line, tags gone, numbers as #, cut long', () => {
    expect(refusalReason('<tool_use_error>Unknown session id 1234\nmore</tool_use_error>')).toBe('Unknown session id #')
    expect(refusalReason('x'.repeat(400))).toHaveLength(160)
  })

  it('tells a command that could not run from one that answered with an exit code', () => {
    const tally = new RefusalTally()
    expect(tally.record('Bash', 'Exit code 1\nsome output', 1)).toBe(true)
    expect(tally.record('Bash', 'Exit code 2\nother output', 2)).toBe(false)
    expect(tally.record('Bash', 'Exit code 127\nglab: command not found', 3)).toBe(true)
    expect(isPlainExit('Bash', 'Exit code 1\nsome output')).toBe(true)
    expect(isPlainExit('Bash', 'Exit code 126\nx: Permission denied')).toBe(false)
    expect(isPlainExit('mcp__apiary__offer', 'Exit code 1')).toBe(false)
    expect(isPlainExit('Bash', 'Command timed out after 120000ms')).toBe(false)
  })

  it('names a refused result from the tool use it answers, and skips results that succeeded', () => {
    const names = new Map([['a', 'mcp__apiary__offer'], ['b', 'Bash']])
    const message = { content: [
      { type: 'tool_result', tool_use_id: 'a', is_error: true, content: [{ type: 'text', text: 'offer says: no' }] },
      { type: 'tool_result', tool_use_id: 'b', content: 'ok' },
      { type: 'tool_result', tool_use_id: 'c', is_error: true, content: 'Hook denied' },
    ] }
    expect(toolErrorsIn(message, names)).toEqual([
      { id: 'a', tool: 'mcp__apiary__offer', text: 'offer says: no' },
      { id: 'c', tool: 'unknown tool', text: 'Hook denied' },
    ])
  })

  it('shows the latest kinds first, at most a few, and keeps a bounded number', () => {
    const tally = new RefusalTally()
    for (let i = 0; i < 40; i++) tally.record(`tool${String(i)}`, 'no', i)
    expect(tally.record('tool39', 'no', 99)).toBe(false)
    expect(tally.record('tool0', 'no', 100)).toBe(true)
    const shown = tally.list()
    expect(shown).toHaveLength(REFUSALS_SHOWN)
    expect(shown.slice(0, 2).map((r) => [r.tool, r.count])).toEqual([['tool0', 1], ['tool39', 2]])
  })
})
