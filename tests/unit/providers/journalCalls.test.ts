import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import type { TranscriptBlock, TranscriptMessage } from '@shared/domain/transcript'
import { createSessionJournal } from '../../../src/main/providers/journal/journal'
import type { SessionJournal } from '../../../src/main/providers/journal/types'
import { TranscriptReader } from '../../../src/main/transcript/transcriptReader'
import { sessionFileIn } from '../../../src/main/sources/claudeProjects'

const id = asSessionId('0199a213-81c0-7800-8aa1-bbab2a035a53')
let root: string
let file: string
let journal: SessionJournal

const of = (uuid: string, role: 'user' | 'assistant', ...blocks: TranscriptBlock[]): TranscriptMessage => ({ uuid, role, timestampMs: 1000, isSidechain: false, blocks })
const says = (uuid: string, role: 'user' | 'assistant', text: string) => of(uuid, role, { type: 'text', text })
/** A call and its result, as two messages. */
const call = (callId: string, command: string, output = `ran ${command}`, name = 'Bash') => [
  of(`${callId}:use`, 'assistant', { type: 'tool_use', id: callId, name, input: { command } }),
  of(`${callId}:result`, 'user', { type: 'tool_result', toolUseId: callId, content: output, isError: false }),
]

const read = async (): Promise<string[]> => (await new TranscriptReader().readTranscriptPage(file)).messages
  .flatMap((m) => m.blocks.map((b) => (b.type === 'tool_use' ? `call ${JSON.stringify(b.input)}` : b.type === 'tool_result' ? b.content : 'text' in b ? b.text : b.type)))

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'apiary-journal-calls-'))
  file = sessionFileIn(root, '/work', id)
  journal = createSessionJournal({ root, textReplaced: vi.fn(), updateEngine: vi.fn(), now: () => 5000 })
  await journal.create({ sessionId: id, cwd: '/work', title: null, startedAtMs: 0 })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('a conversation read back under other ids for its calls', () => {
  const live = [says('m1', 'user', 'Build it'), ...call('u1:call_a', 'make'), ...call('u1:call_b', 'make test'), says('u1:msg', 'assistant', 'Built.')]
  const again = [says('t1:item-1', 'user', 'Build it'), ...call('t1:item-2', 'make'), ...call('t1:item-3', 'make test'), says('t1:item-4', 'assistant', 'Built.')]

  it('is the same conversation: nothing is missed, and nothing is written twice', async () => {
    await journal.append(id, live)
    const before = await read()
    expect(await journal.reconcile(id, again, 9000)).toBe('same')
    expect(await read()).toEqual(before)
  })

  it('gets only what is new, once', async () => {
    await journal.append(id, live)
    const more = [...again, says('t2:item-1', 'user', 'Again'), ...call('t2:item-2', 'make'), says('t2:item-3', 'assistant', 'Built again.')]
    expect(await journal.reconcile(id, more, 9000)).toBe('appended')
    expect(await journal.reconcile(id, more, 9000)).toBe('same')
    expect((await read()).slice(-4)).toEqual(['Again', 'call {"command":"make"}', 'ran make', 'Built again.'])
    expect(await read()).toHaveLength(10)
  })

  it('knows a call that is worded otherwise when it is read back', async () => {
    await journal.append(id, live)
    const reworded = again.map((m) => ({ ...m, blocks: m.blocks.map((b) => (b.type === 'tool_use' ? { ...b, input: { command: 'make', cwd: '/work' } } : b)) }))
    expect(await journal.reconcile(id, reworded, 9000)).toBe('same')
  })

  it('still misses a call that is not there', async () => {
    await journal.append(id, live)
    expect(await journal.reconcile(id, again.filter((m) => !m.uuid.startsWith('t1:item-3')), 9000)).toBe('kept')
    expect(await read()).toHaveLength(6)
  })

  it('does not take one call for another whose id it now has', async () => {
    const [ask, answer] = [says('m1', 'user', 'Look'), says('m2', 'assistant', 'Seen.')]
    await journal.append(id, [ask, ...call('u1:item-2', 'ls'), ...call('u1:item-3', 'cat a', 'a', 'Read'), answer])
    // Counted from one place further on.
    const shifted = [ask, ...call('u1:item-3', 'ls'), ...call('u1:item-4', 'cat a', 'a', 'Read'), answer, ...call('u1:item-2', 'date', 'today')]
    expect(await journal.reconcile(id, shifted, 9000)).toBe('appended')
    expect(await read()).toEqual(['Look', 'call {"command":"ls"}', 'ran ls', 'call {"command":"cat a"}', 'a', 'Seen.', 'call {"command":"date"}', 'today'])
    expect(await journal.reconcile(id, shifted, 9000)).toBe('same')
  })
})
