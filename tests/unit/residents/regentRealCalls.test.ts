import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REGENT_KIND } from '@shared/domain/residents'
import { kindOf } from '../../../src/main/residents/kinds'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { merge, redact, refusedCalls, STATEFUL, type RefusedCall } from '../../../scripts/regent-refusals.mjs'

vi.mock('../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

/**
 * Every call Regent really made that a tool refused for its shape, read from its transcript by
 * `scripts/regent-refusals.mjs` (free text blanked to as many x's). Each carries a verdict: `accept`
 * (the call now works) or `refuse` (it is still refused, and the refusal names the fix, `says`).
 * A new import arrives `unreviewed`, and this fails until someone decides.
 */
const CALLS = JSON.parse(readFileSync(join(__dirname, '../../fixtures/regent/refusedCalls.json'), 'utf8')) as RefusedCall[]

/** Anything a tool asks of Apiary answers, so only the call's own shape can refuse it. */
const anything = (): unknown => new Proxy(() => {}, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => 'x' : anything()),
  apply: () => anything(),
})
const known = { residents: { currentOrigin: () => 'user', kindOf: () => REGENT_KIND, names: () => [] } }
const deps = new Proxy(known, { get: (t, k) => (k in t ? t[k as keyof typeof t] : anything()) }) as unknown as ToolDeps
const space = anything() as ResidentSpace
const tools = toolsFor(kindOf(REGENT_KIND).capabilities)

/** A time the call gave, moved to an hour from now: the transcript's times are past now. */
function now(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || !('at' in input)) return input
  return { ...input, at: new Date(Date.now() + 3_600_000).toISOString() }
}

describe("Regent's real refused calls", () => {
  it('has a verdict for every call', () => {
    expect(CALLS.filter((c) => c.verdict !== 'accept' && c.verdict !== 'refuse').map((c) => `${c.tool} ${JSON.stringify(c.input).slice(0, 80)}`)).toEqual([])
  })
  const run = async (c: (typeof CALLS)[number]): Promise<{ isError?: boolean; text: string }> => {
    const tool = tools.find((t) => t.name === c.tool)
    expect(tool, `Regent has no tool ${c.tool}`).toBeDefined()
    return tool!.call(now(c.input), { residentId: 'regent', space }, deps)
  }
  for (const [i, c] of CALLS.entries()) {
    if (c.verdict !== 'accept') continue
    it(`${String(i)}: ${c.tool} is accepted — ${c.why ?? ''}`, async () => {
      const r = await run(c)
      expect(r.isError === true && !STATEFUL.test(r.text) ? r.text : null).toBeNull()
    })
  }
  for (const [i, c] of CALLS.entries()) {
    if (c.verdict !== 'refuse') continue
    it(`${String(i)}: ${c.tool} is refused, saying why — ${c.why ?? ''}`, async () => {
      const r = await run(c)
      expect(r.isError).toBe(true)
      expect(r.text).toContain(c.says)
    })
  }
})

describe('the refused-call importer', () => {
  const use = (id: string, name: string, input: unknown): string => JSON.stringify({ message: { content: [{ type: 'tool_use', id, name, input }] } })
  const result = (id: string, text: string): string => JSON.stringify({ timestamp: '2026-12-17T20:46:00Z', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: [{ type: 'text', text }] }] } })
  const jsonl = [
    use('a', 'mcp__apiary__remind_me_at', { at: '2026-12-18T10:00:00+10:30', text: 'Check the nightly for the owner' }),
    result('a', "Unknown argument text; this tool takes at, about, subject. This tool's input schema was not in your prompt when you called it."),
    use('b', 'mcp__apiary__send_to_session', { sessionId: 's', text: 'go' }), result('b', 'Unknown session id: s'),
    use('c', 'ToolSearch', { query: 'offer' }), result('c', 'PreToolUse:ToolSearch hook error: Proactive turns act only through Apiary tools'),
    use('d', 'mcp__apiary__remind_me_at', { at: '2026-12-18T10:00:00+10:30', text: 'Check the nightly for the owner' }), result('d', 'Unknown argument text'),
  ].join('\n')

  it('keeps shape refusals of Apiary tools once each, blanks what was said, and drops stateful ones and other tools', () => {
    expect(refusedCalls(jsonl)).toEqual([{
      tool: 'remind_me_at', input: { at: '2026-12-18T10:00:00+10:30', text: 'x'.repeat('Check the nightly for the owner'.length) },
      refusedWith: 'Unknown argument text; this tool takes at, about, subject.', at: '2026-12-17',
    }])
  })
  it('blanks free text inside nested choices but keeps ids, kinds and paths', () => {
    expect(redact({ choices: [{ kind: 'sendToSession', sessionId: 'abc', message: 'secret plan' }], path: '/projects/1/jobs/2' }))
      .toEqual({ choices: [{ kind: 'sendToSession', sessionId: 'abc', message: 'x'.repeat(11) }], path: '/projects/1/jobs/2' })
  })
  it('adds only new calls, as unreviewed', () => {
    const found = refusedCalls(jsonl)
    expect(merge(found, found).added).toBe(0)
    expect(merge([], found).calls[0]?.verdict).toBe('unreviewed')
  })
})
