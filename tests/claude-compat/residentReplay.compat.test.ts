import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isRecord } from '@shared/guards'
import { parseLine, replayedTextsOf, userLine, type Line } from '../../src/main/chat/protocol'
import { residentFlags } from '../../src/main/residents/residentFlags'
import { cleanup, MODEL, newSession } from './liveClaude'

/**
 * A resident's turn guard learns that a line was answered only from its replay: under the flags every
 * resident's claude starts with, the installed Claude Code must replay each message it is sent, with
 * the text as written, before the `result` of the turn that answers it. Two lines written back to back
 * cover a message that arrives while a turn runs. Run by `npm run test:claude-compat` (the maintainer,
 * at release), never by default: it spends Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
const FIRST = 'Reply with exactly the word: one'
const SECOND = 'Now reply with exactly the word: two'

afterEach(() => { cleanup() })

/** Every line claude printed for the two messages, until its last `result`. */
async function run(messages: string[] = [FIRST, SECOND]): Promise<Line[]> {
  const s = newSession()
  const mcpConfig = join(s.cwd, 'mcp.json')
  writeFileSync(mcpConfig, JSON.stringify({ mcpServers: {} }))
  const flags = residentFlags({ mcpConfig, model: MODEL, systemPrompt: 'Answer briefly.', permissionMode: 'auto' }, null)
  const child = spawn('claude', [...flags, '--session-id', s.id], { cwd: s.cwd, env: process.env, stdio: ['pipe', 'pipe', 'inherit'] })
  const lines: Line[] = []
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    const parts = buffer.split('\n')
    buffer = parts.pop() ?? ''
    for (const line of parts.map(parseLine)) if (line !== null) lines.push(line)
  })
  for (const m of messages) child.stdin.write(`${JSON.stringify(userLine(m))}\n`)
  try {
    // Done at the second `result`, or at the first when claude folded SECOND into that turn.
    await vi.waitFor(() => { expect(results(lines).length >= 2 || (messages.length === 2 && folded(lines))).toBe(true) }, { timeout: 240_000, interval: 500 })
  } finally {
    child.stdin.end()
    child.kill()
  }
  return lines
}

const results = (lines: Line[]): number[] => lines.flatMap((l, i) => (l.type === 'result' ? [i] : []))

/** The text of an `assistant` message (a subagent's included), or ''. */
function assistantText(line: Line): string {
  if (line.type !== 'assistant' || !isRecord(line.message) || !Array.isArray(line.message.content)) return ''
  return line.message.content.map((b: unknown) => (isRecord(b) && typeof b.text === 'string' ? b.text : '')).join('')
}

/** Claude answered SECOND in the first turn: its reply came before the first `result`. */
function folded(lines: Line[]): boolean {
  const first = results(lines)[0]
  return first !== undefined && lines.slice(0, first).some((l) => /\btwo\b/i.test(assistantText(l)))
}

describe.skipIf(!LIVE)("a resident's messages are replayed on the installed Claude Code", () => {
  it('replays each message once, as written, in order, and SECOND after the first result unless that turn answered it', async () => {
    const lines = await run()
    const replays = lines.flatMap((l, i) => {
      const texts = replayedTextsOf(l)
      return texts === null ? [] : texts.map((text) => ({ text, at: i }))
    })
    expect(replays.map((r) => r.text)).toEqual([FIRST, SECOND])
    const [firstResult, secondResult] = results(lines)
    expect(firstResult).toBeDefined()
    expect(replays[0]?.at).toBeLessThan(firstResult ?? -1)
    if (folded(lines)) {
      // One turn took both: both replays come before the result that answers them.
      expect(replays[1]?.at).toBeLessThan(firstResult ?? -1)
    } else {
      // SECOND got a turn of its own: a replay before the first result would let that result answer it early.
      expect(replays[1]?.at).toBeGreaterThan(firstResult ?? Infinity)
      expect(replays[1]?.at).toBeLessThan(secondResult ?? -1)
    }
  }, 300_000)

  it('a burst written while idle: every line is replayed, in order, each before the result that answers it', async () => {
    // Lines queued behind the first are taken in as one message, a text block each (measured on 2.1.341).
    const burst = ['Reply with exactly the word: one', 'Reply with exactly the word: two', 'Reply with exactly the word: three']
    const lines = await run(burst)
    const replays = lines.flatMap((l, i) => (replayedTextsOf(l) ?? []).map((text) => ({ text, at: i })))
    expect(replays.map((r) => r.text)).toEqual(burst)
    const last = results(lines).at(-1) ?? -1
    expect(replays.every((r) => r.at < last)).toBe(true)
  }, 300_000)
})
