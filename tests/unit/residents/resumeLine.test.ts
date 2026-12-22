import { describe, expect, it } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { SendResult } from '@shared/domain/chat'
import type { SessionHit } from '@shared/domain/residents'
import { DAY_MS } from '@shared/time'
import type { ResumeFacts } from '../../../src/main/knowledge/types'
import { factsText } from '../../../src/main/residents/mcp/resumeLine'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'

const NOW = Date.now()
const facts = (over: Partial<ResumeFacts> = {}): ResumeFacts => ({
  lastActive: NOW - 9 * DAY_MS, size: { unit: 'tokens', count: 140_400 }, branch: 'fix/login', folder: null, ...over,
})

describe('factsText', () => {
  it('gives the age in words next to the time, the size and the branch', () => {
    expect(factsText(facts(), NOW)).toMatch(/^last active \d{4}-\d\d-\d\d .* \(9 days ago\), about 140k tokens of context, on branch fix\/login$/)
  })
  it.each([[30_000, 'just now'], [5 * 60_000, '5 minutes ago'], [3_600_000, '1 hour ago'], [DAY_MS, '1 day ago'], [95 * DAY_MS, '3 months ago']])('words an age of %i ms', (ms, words) => {
    expect(factsText(facts({ lastActive: NOW - ms }), NOW)).toContain(`(${words})`)
  })
  it('words the other sizes, and leaves an unknown one out', () => {
    expect(factsText(facts({ size: { unit: 'messages', count: 1900 } }), NOW)).toContain('large: 1,900 messages')
    expect(factsText(facts({ size: { unit: 'messages', count: 12 } }), NOW)).toContain('), 12 messages')
    expect(factsText(facts({ size: { unit: 'bytes', count: 2_500_000 } }), NOW)).toContain('large: 2.5 MB of transcript')
    expect(factsText(facts({ size: { unit: 'bytes', count: 40_000 } }), NOW)).toContain('40 KB of transcript')
    expect(factsText(facts({ size: null, branch: null }), NOW)).toMatch(/\(9 days ago\)$/)
  })
  it('notes a folder that moved branch or is gone', () => {
    expect(factsText(facts({ folder: { state: 'moved', branch: 'main' } }), NOW)).toContain('on branch fix/login (its folder is now on main)')
    expect(factsText(facts({ folder: { state: 'gone' } }), NOW)).toContain('(its folder no longer exists)')
  })
})

const ID = asSessionId('s1')
const HIT: SessionHit = { sessionId: ID, title: 'Login fix', folder: '/home/someone/work/proj', branch: 'main', lastActive: NOW - 9 * DAY_MS, reason: 'title', topic: null, snippet: null }

function deps(over: Partial<ToolDeps> = {}, how: SendResult = 'sent', known: ResumeFacts | null = facts()): ToolDeps {
  return {
    knowledge: { find: async () => [HIT], topics: async () => [], read: async () => 'the text', resumeFacts: async () => known },
    session: () => ({ title: 'Login fix' }),
    residents: { currentOrigin: () => 'user', kindOf: () => 'regent' },
    desk: () => ({ drive: { send: async () => how, isWatched: () => false }, slack: {} }),
    ...over,
  } as unknown as ToolDeps
}

async function call(name: string, args: unknown, d: ToolDeps): Promise<string> {
  const tool = toolsFor(['sessions.read', 'sessions.drive']).find((t) => t.name === name)
  if (tool === undefined) throw new Error(`no tool ${name}`)
  return (await tool.call(args, { residentId: 'regent' } as Parameters<typeof tool.call>[1], d)).text
}

describe('what Regent is told before and after it resumes', () => {
  it('find_sessions adds the facts and names the folder without its path', async () => {
    const text = await call('find_sessions', { query: 'login' }, deps())
    expect(text).toContain('· proj · last active')
    expect(text).toContain('(9 days ago), about 140k tokens of context, on branch fix/login')
    expect(text).not.toContain('/home/')
  })
  it('find_sessions keeps the branch and age when there are no facts', async () => {
    expect(await call('find_sessions', { query: 'login' }, deps({}, 'sent', null))).toMatch(/\(9 days ago\), on branch main · title$/)
  })
  it('read_session starts with the same facts', async () => {
    expect(await call('read_session', { sessionId: ID }, deps())).toMatch(/^Login fix: last active .*\(9 days ago\), about 140k tokens of context, on branch fix\/login\nthe text$/)
  })
  const send = { sessionId: ID, text: 'go on' }
  it('send_to_session says it resumed a closed session', async () => {
    expect(await call('send_to_session', send, deps({ isRunning: () => false }))).toBe('Resumed Login fix (last active 9 days ago, about 140k tokens of context) and sent.')
  })
  it('says only "Sent" for a running session, and leaves other outcomes alone', async () => {
    expect(await call('send_to_session', send, deps({ isRunning: () => true }))).toBe('Sent to Login fix.')
    expect(await call('send_to_session', send, deps({ isRunning: () => false }, 'queued'))).toMatch(/^Queued/)
    expect(await call('send_to_session', send, deps({ isRunning: () => false }, 'sent', null))).toBe('Resumed Login fix and sent.')
  })
})
