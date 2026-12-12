import { describe, it, expect, afterEach } from 'vitest'
import { appendFileSync, createReadStream, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TokenAggregator } from '../../src/main/statusBar/claudeUsage/tokens'

const NOW = new Date('2026-10-01T12:00:00')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function line(id: string, input = 100, ts = '2026-10-01T10:00:00'): string {
  return JSON.stringify({
    type: 'assistant', timestamp: new Date(ts).toISOString(), requestId: 'r-' + id,
    message: { id, model: 'claude-haiku-4-5', usage: { input_tokens: input, output_tokens: 1 } },
  }) + '\n'
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'apiary-usage-tok-'))
  dirs.push(root)
  const projects = join(root, 'projects')
  mkdirSync(join(projects, '-a'), { recursive: true })
  mkdirSync(join(projects, '-b'), { recursive: true })
  const bytes = { read: 0, calls: 0 }
  const read = async function* (file: string, start: number, end: number): AsyncIterable<Buffer> {
    bytes.calls++
    for await (const chunk of createReadStream(file, { start, end: end - 1 })) {
      bytes.read += (chunk as Buffer).length
      yield chunk as Buffer
    }
  }
  return { projects, bytes, agg: new TokenAggregator(projects, () => NOW, read) }
}

describe('incremental token totals', () => {
  it('re-reads only the appended bytes', async () => {
    const { projects, bytes, agg } = setup()
    const f = join(projects, '-a', 's.jsonl')
    let body = ''
    for (let i = 0; i < 20_000; i++) body += line('m' + String(i), 1)
    writeFileSync(f, body)
    await agg.compute()
    const first = bytes.read
    expect(first).toBe(body.length)
    const added = line('n1') + line('n2') + line('n3')
    appendFileSync(f, added)
    const stats = await agg.compute()
    expect(bytes.read - first).toBe(added.length)
    expect(stats.totals.input).toBe(20_000 + 300)
  })

  it('reads a shrunk or rewritten file again from 0', async () => {
    const { projects, bytes, agg } = setup()
    const f = join(projects, '-a', 's.jsonl')
    writeFileSync(f, line('a') + line('b'))
    await agg.compute()
    const before = bytes.read
    const rewritten = line('c', 7)
    writeFileSync(f, rewritten)
    utimesSync(f, new Date(), new Date(Date.now() + 5000))
    const stats = await agg.compute()
    expect(bytes.read - before).toBe(rewritten.length)
    expect(stats.totals.input).toBe(7)
  })

  it('keeps a message another file also held when its first file is rewritten', async () => {
    const { projects, agg } = setup()
    const a = join(projects, '-a', 's.jsonl')
    writeFileSync(a, line('dup', 5))
    writeFileSync(join(projects, '-b', 't.jsonl'), line('dup', 5))
    expect((await agg.compute()).totals.input).toBe(5)
    writeFileSync(a, line('o', 1))
    utimesSync(a, new Date(), new Date(Date.now() + 5000))
    expect((await agg.compute()).totals.input).toBe(6)
  })

  it('keeps a resumed session\'s messages in the same pass that its original file is deleted', async () => {
    const { projects, agg } = setup()
    const a = join(projects, '-a', 'a.jsonl')
    writeFileSync(a, line('shared', 100))
    // b resumed a: it copies a's history, then adds its own.
    writeFileSync(join(projects, '-a', 'b.jsonl'), line('shared', 100) + line('own', 5))
    expect((await agg.compute()).totals.input).toBe(105)
    rmSync(a)
    expect((await agg.compute()).totals.input).toBe(105)
  })

  it('keeps a fork\'s month when the session it copied leaves the window at a month\'s turn', async () => {
    const { projects } = setup()
    const a = join(projects, '-a', 'a.jsonl')
    writeFileSync(a, line('shared', 100, '2026-05-10T10:00:00'))
    utimesSync(a, new Date('2026-05-10T10:00:00'), new Date('2026-05-10T10:00:00'))
    writeFileSync(join(projects, '-a', 'b.jsonl'), line('shared', 100, '2026-05-10T10:00:00') + line('own', 5, '2026-10-30T10:00:00'))
    let now = new Date('2026-10-31T12:00:00')
    const agg = new TokenAggregator(projects, () => now)
    const october = (s: Awaited<ReturnType<TokenAggregator['compute']>>): number | undefined => s.months.find((m) => m.month === '2026-10')?.input
    expect(october(await agg.compute())).toBe(5)
    now = new Date('2026-11-01T12:00:00')
    expect(october(await agg.compute())).toBe(5)
  })

  it('runs one pass for concurrent compute() calls', async () => {
    const { projects, bytes, agg } = setup()
    writeFileSync(join(projects, '-a', 's.jsonl'), line('a'))
    const [x, y] = await Promise.all([agg.compute(), agg.compute()])
    expect(bytes.calls).toBe(1)
    expect(x).toBe(y)
  })
})
