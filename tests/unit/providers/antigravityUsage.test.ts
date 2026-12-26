import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProgramRun } from '../../../src/main/providers/program/programRuns'
import { createAntigravityUsage } from '../../../src/main/providers/antigravity/usage'

const RECORDED = readFileSync(new URL('../../fixtures/agy/usage.json', import.meta.url), 'utf8')
const NOW = 5_000

const usageOf = (run: ProgramRun, binary: string | null = '/opt/agy', searchPath = true) =>
  createAntigravityUsage({ binary: () => binary, searchPath, run, now: () => NOW })
const answering = (text: string): ProgramRun => () => Promise.resolve(text)

const answer = (buckets: unknown[], name = 'Gemini Models'): string =>
  JSON.stringify({ command: { name: 'usage', data: { groups: [{ name, buckets }] } } })

afterEach(() => { vi.unstubAllEnvs() })

describe('agy usage', () => {
  it('reads the recorded answer', async () => {
    const calls: string[][] = []
    const read = usageOf((program, args) => { calls.push([program, ...args]); return Promise.resolve(RECORDED) })
    expect(await read()).toEqual({
      windows: [{ group: 'Gemini Models', label: 'Weekly Limit', usedPercent: 0, resetsAtMs: Date.parse('2026-12-30T08:58:39Z') }],
      fetchedAtMs: NOW,
    })
    expect(calls[0]).toEqual(['/opt/agy', 'usage', '--json'])
  })

  it('reads several limits of several groups, past what a profile printed first', async () => {
    const text = JSON.stringify({ command: { data: { groups: [
      { name: 'A', buckets: [{ name: 'Weekly Limit Remaining', remaining_fraction: 0.25, reset_time: '2026-12-30T00:00:00Z' }, { name: 'Five Hour Limit Remaining', remaining_fraction: 0 }] },
      { name: 'B', buckets: [{ window: 'weekly', remaining_fraction: 1, reset_time: 'not a time' }] },
    ] } } })
    const { windows } = await usageOf(answering(`welcome\n${text}\n`))()
    expect(windows.map((w) => [w.group, w.label, w.usedPercent, w.resetsAtMs])).toEqual([
      ['A', 'Weekly Limit', 75, Date.parse('2026-12-30T00:00:00Z')],
      ['A', 'Five Hour Limit', 100, null],
      ['B', 'weekly', 0, null],
    ])
  })

  it.each([
    ['not JSON', 'Error: signed out'],
    ['no limits', answer([])],
    ['limits with no fraction', answer([{ name: 'x' }])],
    ['another shape', '{"status":"FAILED"}'],
  ])('rejects an unreadable answer: %s', async (_name, text) => {
    await expect(usageOf(answering(text))()).rejects.toThrow(/usage/)
  })

  it('runs one at a time', async () => {
    let release = (_: string): void => {}
    const run = vi.fn<ProgramRun>(() => new Promise((resolve) => { release = resolve }))
    const read = usageOf(run)
    const [a, b] = [read(), read()]
    await vi.waitFor(() => { expect(run).toHaveBeenCalled() })
    release(RECORDED)
    expect(await a).toBe(await b)
    expect(run).toHaveBeenCalledTimes(1)
    const next = read()
    await vi.waitFor(() => { expect(run).toHaveBeenCalledTimes(2) })
    release(RECORDED)
    await next
  })

  it('never looks for agy when searching is off', async () => {
    const run = vi.fn<ProgramRun>()
    await expect(usageOf(run, null, false)()).rejects.toThrow(/not found/)
    expect(run).not.toHaveBeenCalled()
  })
})
