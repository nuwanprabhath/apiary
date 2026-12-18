import { describe, expect, it } from 'vitest'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startThread, threadHeaps, writeThreadSnapshots } from '../../src/main/exec/threads'

const IDLE = fileURLToPath(new URL('../fixtures/threads/idle.mjs', import.meta.url))

describe('worker threads main has running', () => {
  it("reports a running thread's own heap by name, and forgets it once it exits", async () => {
    const worker = startThread('probe', IDLE)
    await once(worker, 'online')
    const heaps = await threadHeaps()
    const probe = heaps.find((h) => h.name === 'probe')
    expect(probe?.usedBytes).toBeGreaterThan(1024 * 1024)
    worker.postMessage('stop')
    await once(worker, 'exit')
    expect((await threadHeaps()).some((h) => h.name === 'probe')).toBe(false)
  })

  it('writes each running thread its own heap snapshot, numbering a second thread of one name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-threads-'))
    const workers = [startThread('twin', IDLE), startThread('twin', IDLE)]
    try {
      await Promise.all(workers.map((w) => once(w, 'online')))
      const files = (await writeThreadSnapshots(dir)).filter((f) => f.startsWith('twin'))
      expect(files).toEqual(['twin.heapsnapshot', 'twin-2.heapsnapshot'])
      for (const f of files) expect(readFileSync(join(dir, f), 'utf8').slice(0, 40)).toContain('"snapshot"')
    } finally {
      for (const w of workers) w.postMessage('stop')
      await Promise.all(workers.map((w) => once(w, 'exit')))
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
