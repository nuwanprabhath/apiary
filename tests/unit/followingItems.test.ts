import { describe, it, expect } from 'vitest'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { chatItems, followingCalls, withoutToolCalls } from '@shared/chatTimeline'
import { FOLLOWING_TOOL, followingHeader } from '@shared/playbooks/followingHeader'
import { toMessage } from '../../src/main/transcript/transcriptReader'

/**
 * The "Following" row read the way Apiary reads a session file: raw JSONL entries shaped as Claude
 * Code writes an MCP call (`mcp__<server>__<tool>`) and its result, whose content is an array of
 * text blocks, through the transcript reader and then the timeline.
 */

const entry = (uuid: string, role: 'user' | 'assistant', content: unknown, timestamp: string): Record<string, unknown> =>
  ({ type: role, uuid, timestamp, isSidechain: false, message: { role, content } })

const call = (uuid: string, id: string, name: string): Record<string, unknown> =>
  entry(uuid, 'assistant', [{ type: 'tool_use', id, name: FOLLOWING_TOOL, input: { name } }], '2026-12-10T14:01:30.000Z')

const result = (uuid: string, id: string, text: string, isError = false): Record<string, unknown> =>
  entry(uuid, 'user', [{ tool_use_id: id, type: 'tool_result', content: [{ type: 'text', text }], ...(isError ? { is_error: true } : {}) }], '2026-12-10T14:02:00.000Z')

const HEADER = { id: '6f1c1e7e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'Run e2e', updated: '2026-12-10T09:00:00.000Z', values: { runner: 'nuwan-runner' } }
const BODY = 'Follow these instructions now:\n\nRun the e2e suite on nuwan-runner.'
const resultText = (outcome: 'accepted' | 'declined' | 'unasked', body = BODY): string =>
  `${followingHeader({ ...HEADER, outcome })}\n\n${body}`

const read = (...entries: Record<string, unknown>[]): TranscriptMessage[] =>
  entries.flatMap((e) => { const m = toMessage(e); return m === null ? [] : [m] })

const RAW = {
  prompt: entry('u0', 'user', 'Ship it', '2026-12-10T14:01:00.000Z'),
  said: entry('a0', 'assistant', [{ type: 'text', text: 'Running the e2e playbook.' }], '2026-12-10T14:01:20.000Z'),
  call: call('a1', 'toolu_follow', 'Run e2e'),
}

describe('the "Following" row from a session file', () => {
  it('turns an accepted following call and its result into one row with the header, the text and the result time', () => {
    const items = chatItems(read(RAW.prompt, RAW.call, result('r1', 'toolu_follow', resultText('accepted'))))
    expect(items.map((i) => i.kind)).toEqual(['user', 'following'])
    expect(items[1]).toMatchObject({
      kind: 'following', name: 'Run e2e', header: { ...HEADER, outcome: 'accepted' }, text: BODY, timestampMs: Date.parse('2026-12-10T14:02:00.000Z'),
    })
  })

  it.each(['declined', 'unasked'] as const)('reads a %s follow', (outcome) => {
    const items = chatItems(read(RAW.call, result('r1', 'toolu_follow', resultText(outcome, 'The user declined; do not follow it.'))))
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'following', header: { outcome } })
  })

  it('shows a call whose result has not come back as following that name, with no header yet', () => {
    const items = chatItems(read(RAW.call))
    expect(items).toEqual([expect.objectContaining({ kind: 'following', name: 'Run e2e', header: null, text: '' })])
  })

  it('leaves a following result without the header line an ordinary tool call', () => {
    const items = chatItems(read(RAW.call, result('r1', 'toolu_follow', 'This form is out of date; call following again.', true)))
    expect(items).toEqual([expect.objectContaining({ kind: 'tool', name: FOLLOWING_TOOL })])
  })

  it('keeps following calls when tool calls are hidden, and drops the rest', () => {
    const other = entry('a2', 'assistant', [{ type: 'tool_use', id: 'toolu_ls', name: 'Bash', input: { command: 'ls' } }], '2026-12-10T14:03:00.000Z')
    const otherResult = result('r2', 'toolu_ls', 'a\nb')
    const messages = read(RAW.prompt, RAW.said, RAW.call, result('r1', 'toolu_follow', resultText('accepted')), other, otherResult)
    expect(chatItems(withoutToolCalls(messages)).map((i) => i.kind)).toEqual(['user', 'text', 'following'])
  })

  it('maps each following call by its tool-use id, for the transcript view', () => {
    const calls = followingCalls(read(RAW.call, result('r1', 'toolu_follow', resultText('accepted'))))
    expect([...calls.keys()]).toEqual(['toolu_follow'])
    expect(calls.get('toolu_follow')?.header?.values).toEqual({ runner: 'nuwan-runner' })
  })
})
