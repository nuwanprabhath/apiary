import { describe, expect, it } from 'vitest'
import { CodexError } from '../../../../src/main/providers/codex/rpc'
import {
  isNothingToStop, isThreadGone, isThreadHeldElsewhere, listConversations, listModels, readConversation, resumeThread, openThread, steerParams, threadIdOf, turnIdOf, turnParams,
} from '../../../../src/main/providers/codex/threads'
import { greetedCodex } from '../../../providers/codex/scripted'

const ID = '0199a213-81c0-7800-8aa1-bbab2a035a53'
const settings = { cwd: '/p', mode: 'manual', model: null } as const
const page = (data: unknown, nextCursor: string | null = null) => ({ result: { data, nextCursor } })

describe('what is asked', () => {
  it('a start and a resume both say the folder, the policy, the reviewer and the sandbox', async () => {
    const { client, asked } = await greetedCodex({ 'thread/start': [{ result: 1 }], 'thread/resume': [{ result: 2 }] })
    await openThread(client, { ...settings, model: 'gpt-6.1-sol' })
    await resumeThread(client, ID, settings)
    expect(asked('thread/start')[0]?.params).toEqual({ cwd: '/p', model: 'gpt-6.1-sol', approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'workspace-write' })
    expect(asked('thread/resume')[0]?.params).toEqual({ threadId: ID, excludeTurns: true, cwd: '/p', approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'workspace-write' })
  })

  it('a turn, and words for one under way', () => {
    expect(turnParams(ID, 'Run tests', { mode: 'auto', model: 'gpt-6.1-sol', effort: 'ultra' }))
      .toEqual({ threadId: ID, input: [{ type: 'text', text: 'Run tests' }], model: 'gpt-6.1-sol', effort: 'ultra', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' })
    expect(turnParams(ID, 'x', { mode: 'manual', model: null, effort: null })).not.toHaveProperty('model')
    expect(steerParams(ID, 'u', 'Failing tests first.')).toEqual({ threadId: ID, input: [{ type: 'text', text: 'Failing tests first.' }], expectedTurnId: 'u' })
  })
})

describe('what is answered', () => {
  it('a conversation\'s id is text or nothing; what it may look like is the adapter\'s to ask', () => {
    expect(threadIdOf({ thread: { id: ID } })).toBe(ID)
    for (const answer of [{ thread: { id: 3 } }, {}, null]) expect(() => threadIdOf(answer)).toThrow('no id Apiary can use')
    expect([turnIdOf({ turn: { id: 'u' } }), turnIdOf({ turn: {} }), turnIdOf(null)]).toEqual(['u', null, null])
  })

  it('the refusals that mean something are told apart', () => {
    const said = (words: string) => { const e = new CodexError(-32600, words); return [isThreadGone(e), isThreadHeldElsewhere(e), isNothingToStop(e)] }
    expect(said(`no rollout found for thread id ${ID}`)).toEqual([true, false, false])
    expect(said(`thread ${ID} already has an active writer`)).toEqual([false, true, false])
    expect(said('no active turn to interrupt')).toEqual([false, false, true])
    expect(isThreadGone(new Error('no rollout found for thread id x'))).toBe(false)
  })
})

describe('the conversations', () => {
  const row = { id: ID, preview: 'Fix tests', name: 'TUI prototype', cwd: '/p', modelProvider: 'openai', createdAt: 1, updatedAt: 1730831111, status: { type: 'notLoaded' } }

  it('are asked for whatever service they were with, page by page', async () => {
    const { client, asked } = await greetedCodex({ 'thread/list': [page([row], 'next'), page([{ ...row, name: null }, { ...row, name: null, preview: '', updatedAt: null }])] })
    await expect(listConversations(client)).resolves.toEqual([
      { nativeId: ID, cwd: '/p', title: 'TUI prototype', updatedAtMs: 1_730_831_111_999 }, { nativeId: ID, cwd: '/p', title: 'Fix tests', updatedAtMs: 1_730_831_111_999 },
      { nativeId: ID, cwd: '/p', title: null, updatedAtMs: 0 },
    ])
    expect(asked('thread/list').map((m) => m.params)).toEqual([{ limit: 100, sortKey: 'updated_at', modelProviders: [] }, { limit: 100, sortKey: 'updated_at', modelProviders: [], cursor: 'next' }])
  })

  it('leave out one that cannot be a session', async () => {
    const { client } = await greetedCodex({ 'thread/list': [page([{ ...row, id: 7 }, { ...row, cwd: undefined }, { ...row, ephemeral: true }, 'x', row])] })
    await expect(listConversations(client)).resolves.toHaveLength(1)
  })

  it('a page that is not one fails, rather than looking like the end', async () => {
    const { client } = await greetedCodex({ 'thread/list': [page([row], 'next'), { result: { rows: [] } }], 'model/list': [page([], 'same')] })
    await expect(listConversations(client)).rejects.toThrow('Codex answered thread/list in a way Apiary cannot read')
    await expect(listModels(client)).resolves.toEqual([])
  })

  it('one is read whole, with the times Codex keeps and no others', async () => {
    const turn = (id: string, items: unknown[]) => ({ id, status: 'completed', error: null, startedAt: 100, completedAt: 130, items })
    const { client, asked } = await greetedCodex({ 'thread/turns/list': [
      page([turn('u1', [
        { type: 'userMessage', id: 'item-1', content: [{ type: 'text', text: 'Run tests', text_elements: [] }, { type: 'localImage', path: '/a.png' }] },
        { type: 'commandExecution', id: 'item-2', command: 'npm test', status: 'completed', aggregatedOutput: 'ok', exitCode: 0 },
        { type: 'agentMessage', id: 'item-3', text: 'They pass.' },
      ])], 'more'),
      page([turn('u2', [{ type: 'userMessage', id: 'item-1', content: [{ type: 'text', text: 'Thanks' }] }, { type: 'agentMessage' }, null]), 'not a turn', { id: 'u3' }]),
    ] })
    const messages = await readConversation(client, ID)
    expect(messages.map((m) => [m.uuid, m.role, m.timestampMs])).toEqual([
      ['u1:item-1', 'user', 100_000], ['u1:item-2:use', 'assistant', null], ['u1:item-2:result', 'user', null], ['u1:item-3', 'assistant', 130_000], ['u2:item-1', 'user', 100_000],
    ])
    expect(messages[0]?.blocks).toEqual([{ type: 'text', text: 'Run tests\n[localImage]' }])
    expect(asked('thread/turns/list')[0]?.params).toEqual({ threadId: ID, limit: 50, sortDirection: 'asc', itemsView: 'full' })
  })
})
