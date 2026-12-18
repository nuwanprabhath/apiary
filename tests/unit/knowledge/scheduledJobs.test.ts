import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scheduledJobs } from '../../../src/main/knowledge/scheduledJobs'

// The shapes Claude Code wrote for CronCreate and CronDelete (recorded from a real session).
const call = (id: string, name: string, input: Record<string, unknown>): string =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const result = (id: string, text: string, toolUseResult: Record<string, unknown>, isError = false): string =>
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) }] }, toolUseResult })

describe('scheduledJobs', () => {
  let dir = ''
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
  const file = (lines: string[]): string => {
    dir = mkdtempSync(join(tmpdir(), 'apiary-cron-'))
    const f = join(dir, 's.jsonl')
    writeFileSync(f, lines.join('\n'))
    return f
  }

  it('lists the jobs CronCreate made and drops the ones CronDelete removed', async () => {
    const f = file([
      call('t1', 'CronCreate', { cron: '17 * * * *', recurring: true, prompt: 'Relay check:\nlook at #1989' }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'set' }] } }),
      result('t1', 'Scheduled recurring job bd3e8adc (Every hour at :17). Session-only (not written to disk, dies when Claude exits).', { id: 'bd3e8adc', humanSchedule: 'Every hour at :17', recurring: true, durable: false }),
      call('t2', 'CronCreate', { cron: '4,19,34,49 * * * *', recurring: true, prompt: 'every 15 min' }),
      result('t2', 'Scheduled recurring job 1c1fdee6 (4,19,34,49 * * * *).', { id: '1c1fdee6', humanSchedule: '4,19,34,49 * * * *', recurring: true, durable: false }),
      call('t3', 'CronDelete', { id: '1c1fdee6' }),
      result('t3', 'Cancelled job 1c1fdee6.', { id: '1c1fdee6' }),
      call('t4', 'CronCreate', { cron: 'bad', prompt: 'x' }),
      result('t4', 'Invalid cron', {}, true),
      call('t5', 'CronCreate', { cron: '0 9 * * 1', recurring: false, prompt: 'no result yet' }),
    ])
    expect(await scheduledJobs(f)).toEqual([
      { id: 'bd3e8adc', schedule: 'Every hour at :17', recurring: true, durable: false, prompt: 'Relay check: look at #1989' },
    ])
  })

  it('a session that scheduled nothing has no jobs', async () => {
    expect(await scheduledJobs(file([JSON.stringify({ type: 'user', message: { content: 'hi' } })]))).toEqual([])
  })
})
