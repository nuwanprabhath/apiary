import { afterEach, describe, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nextCronTime } from '../../../src/main/knowledge/cronTime'
import { ScheduledJobReader, liveJobs } from '../../../src/main/knowledge/scheduledJobs'
import { forEachLine } from '../../../src/main/transcript/jsonlLines'

const scheduledJobs = (file: string) => new ScheduledJobReader().jobs(file)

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
      { id: 'bd3e8adc', schedule: 'Every hour at :17', recurring: true, durable: false, prompt: 'Relay check: look at #1989', endsAtMs: null },
    ])
  })

  it('a session that scheduled nothing has no jobs', async () => {
    expect(await scheduledJobs(file([JSON.stringify({ type: 'user', message: { content: 'hi' } })]))).toEqual([])
  })

  const at = (iso: string, line: string): string => JSON.stringify({ ...JSON.parse(line) as object, timestamp: iso })
  const made = (n: string, input: Record<string, unknown>, durable = false, iso = '2026-12-22T01:00:00.000Z'): string[] => [
    call(`t${n}`, 'CronCreate', { prompt: 'x', ...input }),
    at(iso, result(`t${n}`, 'ok', { id: `j${n}`, durable })),
  ]

  it('a one-shot whose time passed and a recurring session job over 7 days old are not live; an unknown end is', async () => {
    const madeAt = Date.parse('2026-12-22T01:00:00.000Z')
    const soon = new Date(madeAt + 30 * 60_000)
    const cron = `${String(soon.getMinutes())} ${String(soon.getHours())} ${String(soon.getDate())} ${String(soon.getMonth() + 1)} *`
    const jobs = await scheduledJobs(file([
      ...made('1', { cron, recurring: false }), ...made('2', { cron: '17 * * * *' }), ...made('3', { cron: '17 * * * *' }, true),
      ...made('4', { cron: 'whenever', recurring: false }), '',
    ]))
    const live = (now: number): string[] => liveJobs(jobs, now).map((j) => j.id)
    expect(live(madeAt + 29 * 60_000)).toEqual(['j1', 'j2', 'j3', 'j4'])
    expect(live(madeAt + 30 * 60_000)).toEqual(['j2', 'j3', 'j4'])
    expect(live(madeAt + 7 * 24 * 60 * 60_000)).toEqual(['j3', 'j4'])
  })

  it('reads a long transcript once, then only what it gained, and nothing while it is unchanged', async () => {
    const filler = `${JSON.stringify({ type: 'user', message: { content: 'x'.repeat(1000) } })}\n`
    const f = file([...made('1', { cron: '17 * * * *' }), filler.repeat(2000)])
    const reads: number[] = []
    const reader = new ScheduledJobReader(async (path, range, visit) => {
      reads.push((range.end ?? Infinity) - range.start)
      return forEachLine(path, range, visit)
    })
    const ids = async (): Promise<string[]> => (await reader.jobs(f)).map((j) => j.id)
    expect(reader.lastKnown(f)).toEqual([])
    const whole = statSync(f).size
    // Two callers at once share one read.
    expect(await Promise.all([ids(), ids()])).toEqual([['j1'], ['j1']])
    for (let tick = 0; tick < 5; tick++) await ids()
    expect(reads).toEqual([whole])
    const more = `${made('2', { cron: '5 * * * *' }).join('\n')}\n`
    // A line still being written is read again once it is whole.
    appendFileSync(f, more.slice(0, -20))
    expect(await ids()).toEqual(['j1'])
    appendFileSync(f, more.slice(-20))
    expect(await ids()).toEqual(['j1', 'j2'])
    expect(reads.slice(1).reduce((a, b) => a + b, 0)).toBeLessThan(2 * more.length)
    expect(reader.lastKnown(f).map((j) => j.id)).toEqual(['j1', 'j2'])
  })

  it('reads again from the top when the file was replaced, and rejects while it is gone, keeping the last answer', async () => {
    const f = file([...made('1', { cron: '17 * * * *' }), ...made('2', { cron: '5 * * * *' }), ''])
    const reader = new ScheduledJobReader()
    expect(await reader.jobs(f)).toHaveLength(2)
    rmSync(f)
    await expect(reader.jobs(f)).rejects.toThrow('ENOENT')
    expect(reader.lastKnown(f)).toHaveLength(2)
    writeFileSync(f, `${made('3', { cron: '5 * * * *' }).join('\n')}\n`)
    expect((await reader.jobs(f)).map((j) => j.id)).toEqual(['j3'])
    writeFileSync(f, `${made('4', { cron: '5 * * * *' }).join('\n')}\n`)
    utimesSync(f, new Date(), new Date(Date.now() + 5000))
    expect((await reader.jobs(f)).map((j) => j.id)).toEqual(['j4'])
  })
})

describe('nextCronTime', () => {
  const from = new Date(2026, 11, 22, 10, 30).getTime()
  it.each([
    ['31 10 * * *', new Date(2026, 11, 22, 10, 31)],
    ['30 10 * * *', new Date(2026, 11, 23, 10, 30)],
    ['*/20 9-11 * * *', new Date(2026, 11, 22, 10, 40)],
    ['0 9 1 1 *', new Date(2027, 0, 1, 9, 0)],
    ['0 9 * * 7', new Date(2026, 11, 27, 9, 0)],
    // Both a day of the month and a weekday: either is enough.
    ['0 9 31 * 4', new Date(2026, 11, 24, 9, 0)],
  ])('%s', (cron, expected) => { expect(nextCronTime(cron, from)).toBe(expected.getTime()) })
  it.each(['0 9 * * MON', '61 * * * *', '* * * *', '0 0 31 2 *'])('%s cannot be told', (cron) => { expect(nextCronTime(cron, from)).toBeNull() })
})
