import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AccountId } from '@shared/domain/ids'
import { Digester } from '../../../src/main/knowledge/digester'
import { KnowledgeStore } from '../../../src/main/knowledge/knowledgeStore'

const line = (role: string, text: string): string => JSON.stringify({ type: role, message: { role, content: [{ type: 'text', text }] } })

function build(lines: string[], gateAllows: () => boolean, onRun: () => void, mayRead: () => boolean = () => true): { digester: Digester } {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-dg-'))
  const file = join(dir, 's.jsonl')
  writeFileSync(file, `${lines.join('\n')}\n`)
  const holder: { digester: Digester } = { digester: undefined as unknown as Digester }
  holder.digester = new Digester({
    store: new KnowledgeStore(join(dir, 'k.db')),
    sessions: () => [{ sessionId: 's', file, cwd: '/w', lastActive: 1, accountId: 'main' as AccountId }],
    runner: { run: async () => { onRun(); return JSON.stringify({ structured_output: { topics: [] } }) } },
    accounts: { launchEnv: () => ({}) },
    residentsDir: join(dir, 'residents'),
    gateAllows, mayRead,
    wait: async () => { holder.digester.pause() },
  })
  return holder
}

describe('Digester privacy gate', () => {
  it('sends no further window once the gate closes mid-pass', async () => {
    let open = true
    let calls = 0
    const lines = Array.from({ length: 6 }, (_, i) => line(i % 2 === 1 ? 'assistant' : 'user', 'x'.repeat(30_000)))
    const { digester } = build(lines, () => open, () => { calls += 1; open = false })
    digester.resume({ model: 'haiku', lookback: null, shouldPause: () => false })
    await digester.idle()
    expect(calls).toBe(1)
  })

  it('a withheld session is not read, and its digest is forgotten once it is withheld', async () => {
    let readable = false
    let calls = 0
    const { digester } = build([line('user', 'hi')], () => true, () => { calls += 1 }, () => readable)
    const pass = async (): Promise<void> => {
      digester.resume({ model: 'haiku', lookback: null, shouldPause: () => false })
      await digester.idle()
    }
    await pass()
    expect([calls, digester.progress().total, digester.indexSize().sessions]).toEqual([0, 0, 0])
    readable = true
    await pass()
    expect([calls, digester.indexSize().sessions]).toEqual([1, 1])
    digester.forgetWithheld()
    expect(digester.indexSize().sessions).toBe(1)
    readable = false
    digester.forgetWithheld()
    expect(digester.indexSize().sessions).toBe(0)
  })

  it('treats a gate that throws as closed', async () => {
    let calls = 0
    const { digester } = build([line('user', 'hi')], () => { throw new Error('boom') }, () => { calls += 1 })
    digester.resume({ model: 'haiku', lookback: null, shouldPause: () => false })
    await digester.idle()
    expect(calls).toBe(0)
  })
})
