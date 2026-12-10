import { describe, it, expect } from 'vitest'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { BackgroundTaskTally, runningBackgroundTasks, withFileDetails } from '@shared/backgroundTasks'
import { toMessage } from '../../src/main/transcript/transcriptReader'

/**
 * Background agents read the way Apiary reads them: raw JSONL entries, shaped as claude 2.1.336
 * writes them (a reri session, scrubbed), through the reader and then the tally. The tally's own
 * tests feed it ready-made messages, which is how a resume read from a real file went unseen: the
 * file writes a tool result as an array of text blocks, and the reader turned that into escaped JSON.
 */

const AGENT_ID = 'a1da549ae9eb057cc'

const entry = (uuid: string, role: 'user' | 'assistant', content: unknown, timestamp = '2026-12-04T01:28:15.000Z'): Record<string, unknown> =>
  ({ type: role, uuid, timestamp, isSidechain: false, message: { role, content } })

const textResult = (toolUseId: string, text: string): unknown[] =>
  [{ tool_use_id: toolUseId, type: 'tool_result', content: [{ type: 'text', text }] }]

const RAW = {
  start: [
    entry('a1', 'assistant', [{ type: 'tool_use', id: 'toolu_start', name: 'Agent', input: { name: 'fixer', description: 'Apply the review fixes', subagent_type: 'general-purpose', prompt: '…' } }], '2026-12-03T22:55:58.000Z'),
    entry('r1', 'user', textResult('toolu_start', `Async agent launched successfully. (This tool result is internal metadata.)\nagentId: ${AGENT_ID} (internal ID)\noutput_file: /tmp/claude-1000/p/s/tasks/${AGENT_ID}.output`), '2026-12-03T22:55:58.000Z'),
  ],
  finished: entry('n1', 'user', `<task-notification>\n<task-id>${AGENT_ID}</task-id>\n<tool-use-id>toolu_start</tool-use-id>\n<status>completed</status>\n<summary>Agent "Apply the review fixes" finished</summary>\n</task-notification>`),
  resume: [
    entry('a2', 'assistant', [{ type: 'tool_use', id: 'toolu_send', name: 'SendMessage', input: { to: 'fixer', summary: 'Fix lookup navigation', message: '…' } }]),
    entry('r2', 'user', textResult('toolu_send', JSON.stringify({ success: true, message: 'Resuming agent fixer', resumedAgentId: AGENT_ID, pin: { id: AGENT_ID, name: 'fixer', ref: 'cdc944' } }))),
  ],
  handBackByName: entry('h1', 'user', 'Another Claude session sent a message:\n<agent-message from="fixer">\n[Subagent hand-back] The text below is the final report of a subagent…'),
}

const read = (...entries: Record<string, unknown>[]): TranscriptMessage[] =>
  entries.flatMap((e) => { const m = toMessage(e); return m === null ? [] : [m] })

describe('background agents read from a claude 2.1.336 file', () => {
  it('reads a tool result written as text blocks as its text', () => {
    const block = read(RAW.resume[1]!)[0]?.blocks[0]
    expect(block).toMatchObject({ type: 'tool_result', toolUseId: 'toolu_send', isError: false })
    expect(block?.type === 'tool_result' ? block.content : '').toContain(`"resumedAgentId":"${AGENT_ID}"`)
  })

  it('lists an agent a SendMessage resumed until its next notification', () => {
    const before = read(...RAW.start, RAW.finished)
    expect(runningBackgroundTasks(before)).toEqual([])
    const resumed = read(...RAW.start, RAW.finished, ...RAW.resume)
    expect(runningBackgroundTasks(resumed).map((t) => [t.taskId, t.description])).toEqual([[AGENT_ID, 'Apply the review fixes']])
    const tally = new BackgroundTaskTally()
    tally.add(resumed)
    expect(withFileDetails([], tally.tasks(), tally.ended(), tally.resumedTasks()).map((t) => t.taskId)).toEqual([AGENT_ID])
    expect(runningBackgroundTasks([...resumed, ...read(RAW.finished)])).toEqual([])
  })

  it('ends a resumed agent on a hand-back that names it by the name it was given', () => {
    expect(runningBackgroundTasks(read(...RAW.start, RAW.finished, ...RAW.resume, RAW.handBackByName))).toEqual([])
    // A long session's loaded page may hold the resume but not the start: the resume names it too.
    expect(runningBackgroundTasks(read(...RAW.resume))).toHaveLength(1)
    expect(runningBackgroundTasks(read(...RAW.resume, RAW.handBackByName))).toEqual([])
  })

  it("drops an agent claude moved to the background itself once its call says the report was delivered", () => {
    // claude's own list kept such agents after they ended (2.1.336); the file writes no notification for them.
    const id = 'ae6ce053fc7b66bce'
    const delivered = read(
      entry('a4', 'assistant', [{ type: 'tool_use', id: 'toolu_fg', name: 'Agent', input: { description: 'Read the flavours page', subagent_type: 'web-fetch', prompt: '…' } }]),
      entry('r4', 'user', textResult('toolu_fg', `  This agent's report was delivered to you as a message from "${id}" (its SubagentHandback call). Read it there; it is not repeated here.`)),
    )
    const tally = new BackgroundTaskTally()
    tally.add(delivered)
    const listedByClaude = [{ taskId: id, description: 'Read the flavours page', kind: 'agent' as const, command: null, startedAtMs: 1 }]
    expect(withFileDetails(listedByClaude, tally.tasks(), tally.ended(), tally.resumedTasks())).toEqual([])
  })

  it('never lists a finished foreground agent, whose result ends with its agentId (2.1.340)', () => {
    // The whole result as claude wrote it: the trailer names the agent like a background launch does.
    const id = 'ae6ce053fc7b66bce'
    const finished = read(
      entry('a5', 'assistant', [{ type: 'tool_use', id: 'toolu_fg2', name: 'Agent', input: { description: 'Read Nectar flavors page', subagent_type: 'web-fetch', prompt: '…' } }]),
      entry('r5', 'user', textResult('toolu_fg2', [
        `  This agent's report was delivered to you as a message from "${id}" (its SubagentHandback call). Read it there; it is not repeated here.`,
        '  ',
        '  [Harness note, not part of the agent\'s report: WebFetch saved no files during this run.]',
        `agentId: ${id} (use SendMessage with to: '${id}', summary: '<5-10 word recap>' to continue this agent)`,
        '<usage>subagent_tokens: 16916',
        'tool_uses: 1',
        'duration_ms: 16561</usage>',
      ].join('\n'))),
    )
    expect(runningBackgroundTasks(finished)).toEqual([])
  })

  it('never lists a foreground agent that answered with its report and agentId', () => {
    const finished = read(
      entry('a6', 'assistant', [{ type: 'tool_use', id: 'toolu_fg3', name: 'Agent', input: { description: 'Look it up', subagent_type: 'general-purpose', prompt: '…' } }]),
      entry('r6', 'user', textResult('toolu_fg3', 'The page says 4 vCPUs.\nagentId: a0b1c2d3e4f5a6b7c (use SendMessage with to: \'a0b1c2d3e4f5a6b7c\' to continue this agent)')),
    )
    expect(runningBackgroundTasks(finished)).toEqual([])
  })

  it('still reads a result that holds more than text as its JSON', () => {
    const mixed = entry('r3', 'user', [{ tool_use_id: 't', type: 'tool_result', content: [{ type: 'text', text: 'shot' }, { type: 'image', source: { type: 'base64', data: 'AA' } }] }])
    const block = read(mixed)[0]?.blocks[0]
    expect(block?.type === 'tool_result' ? block.content : '').toContain('"type":"image"')
  })
})
