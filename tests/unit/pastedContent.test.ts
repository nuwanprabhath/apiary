import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { stillQueued } from '@shared/chatTimeline'
import { toMessage } from '../../src/main/transcript/transcriptReader'
import { extractMeta } from '../../src/main/scanner/sessionScanner'

/**
 * Claude Code 2.1.341 writes a pasted message wrapped in `<pasted_content id="…">` tags, closing tag
 * and all, as read from a real session file (a message pasted while Claude was working, recorded as a
 * `queued_command` attachment).
 */
const SENT = 'Once you done, create a MR and watch for CR comments.\n\nLet me know once this MR is ready for human review.'
const WRAPPED = `<pasted_content id="87a4">\n${SENT}\n</pasted_content id="87a4">`

const queued = (prompt: string): Record<string, unknown> => ({
  type: 'attachment', uuid: 'att-1', timestamp: '2026-12-10T00:14:21.083Z', isSidechain: false,
  attachment: { type: 'queued_command', prompt, source_uuid: 'src-1', commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true },
})
const user = (content: unknown): Record<string, unknown> => ({
  type: 'user', uuid: 'u-1', timestamp: '2026-12-10T00:14:21.083Z', isSidechain: false, message: { role: 'user', content },
})
const textOf = (entry: Record<string, unknown>): string =>
  (toMessage(entry)?.blocks ?? []).flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n')

describe('a message Claude Code wrapped in pasted_content tags', () => {
  it('reads a pasted mid-turn message as the text that was sent', () => {
    expect(textOf(queued(WRAPPED))).toBe(SENT)
  })

  it('reads a pasted message sent between turns as the text that was sent', () => {
    expect(textOf(user(WRAPPED))).toBe(SENT)
    expect(textOf(user([{ type: 'text', text: WRAPPED }]))).toBe(SENT)
  })

  it('keeps the words typed around a paste', () => {
    expect(textOf(user(`Look at this:\n${WRAPPED}\nthanks`))).toBe(`Look at this:\n${SENT}\nthanks`)
  })

  it('takes the message typed into the terminal off the queue once the file has it', () => {
    const message = toMessage(queued(WRAPPED))
    const typed = [{ id: 'terminal-1', text: SENT, sentAt: Date.parse('2026-12-10T00:14:20.000Z') }]
    expect(stillQueued(typed, message === null ? [] : [message])).toEqual([])
  })

  it('titles a session that began with a paste by what was pasted', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'apiary-paste-')), '7d0c1f8e-0000-4000-8000-000000000001.jsonl')
    writeFileSync(file, `${JSON.stringify({ ...user(WRAPPED), sessionId: '7d0c1f8e-0000-4000-8000-000000000001', cwd: '/w' })}\n`)
    expect((await extractMeta(file)).firstPrompt).toBe(SENT)
  })
})
