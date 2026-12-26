import { test, expect } from '@playwright/test'
import { closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApiary, importAll, expectStays } from '../helpers'

/**
 * Main's memory and CPU against budgets, on a library at the scale real ones reach: a transcript
 * over V8's 512 MB string limit, another of 250 MB, 200 small sessions, and a pasted image older
 * than the retention period, so the background work that reads transcripts (the retention sweep, the
 * search index, opening the big one in chat view) runs on it.
 *
 * Peak memory is the kernel's high-water mark of main's resident set (`resourceUsage().maxRSS`),
 * not a sample: a spike between samples is what this exists to catch. In 1.116 the sweep read every
 * transcript whole, main's heap reached 2.2 GB for seconds, and no test saw it.
 *
 * Opt-in (`npm run test:budget`; config/playwright/e2e.config.ts ignores it otherwise): it writes 850 MB.
 * `nightly-budget.yml` runs it on Linux.
 */

/** Main's peak resident memory over the whole run; startup alone is about 200 MB on Linux. */
const PEAK_RSS_MB = 600
/** Main's heap in use once the work is done and a GC has run. */
const SETTLED_HEAP_MB = 100
/** Main's CPU while idle, as a share of one core over `IDLE_WINDOW_MS` (search indexing may still be finishing; a loop that spins reads near 100). */
const IDLE_CPU_PERCENT = 25
const IDLE_WINDOW_MS = 20_000
/** Each window's renderer, working set. */
const RENDERER_MB = 600

const IMAGE = 'old-paste.png'

/** A transcript of about `mb` MB of user and assistant turns; `mention` adds a line naming the old image. */
function writeTranscript(dir: string, mb: number, filler: string, mention: boolean): string {
  const id = randomUUID()
  const fd = openSync(join(dir, `${id}.jsonl`), 'w')
  const text = filler.repeat(400)
  const target = mb * 1048576
  const start = Date.now() - 86_400_000
  let bytes = 0
  for (let i = 0; bytes < target; i += 1) {
    const role = i % 2 === 0 ? 'user' : 'assistant'
    const line = `${JSON.stringify({ type: role, uuid: randomUUID(), sessionId: id, cwd: '/work/budget', timestamp: new Date(start + i * 1000).toISOString(), message: { role, content: [{ type: 'text', text: `${String(i)} ${text}` }] } })}\n`
    writeSync(fd, line)
    bytes += Buffer.byteLength(line)
  }
  if (mention) {
    writeSync(fd, `${JSON.stringify({ type: 'user', uuid: randomUUID(), sessionId: id, cwd: '/work/budget', timestamp: new Date().toISOString(), message: { role: 'user', content: `look at ~/apiary/pasted-images/${IMAGE}` } })}\n`)
  }
  closeSync(fd)
  return id
}

test('main stays within its memory and CPU budgets on a large library', async () => {
  test.setTimeout(900_000)
  const lib = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-budget-')))
  const projects = join(lib, 'projects', '-work-budget')
  mkdirSync(projects, { recursive: true })
  // ASCII, so 600 MB is 600 M characters: over V8's limit, a string this file can never become.
  const huge = writeTranscript(projects, 600, 'lorem ipsum ', true)
  writeTranscript(projects, 250, 'résumé ☃ ', false)
  for (let i = 0; i < 200; i += 1) writeTranscript(projects, 0.05, 'small ', false)

  const h = await launchApiary({ configRoot: lib, settings: { transcriptChat: true, diagnosticsEnabled: true } })
  const results: Record<string, number | boolean> = {}
  try {
    const userData = await h.app.evaluate(({ app }) => app.getPath('userData'))
    mkdirSync(join(userData, 'pasted-images'), { recursive: true })
    const image = join(userData, 'pasted-images', IMAGE)
    writeFileSync(image, Buffer.from([137, 80, 78, 71]))
    await h.app.evaluate((_e, path) => {
      const old = new Date(Date.now() - 400 * 86_400_000)
      process.getBuiltinModule('node:fs').utimesSync(path, old, old)
    }, image)
    await importAll(h.page)

    // The first sweep runs a minute after launch; diagnostics are on so its line says when it is done.
    await expect.poll(() => h.app.evaluate(({ app }) => {
      const fs = process.getBuiltinModule('node:fs')
      try { return fs.readFileSync(`${app.getPath('userData')}/logs/apiary.log`, 'utf8').includes('"retention sweep"') } catch { return false }
    }), { timeout: 180_000, intervals: [2000] }).toBe(true)

    await h.app.evaluate(({ BrowserWindow }, id) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-session-requested', id) }, huge)
    await expect(h.page.locator('[data-testid="session-tab"][data-active="true"]')).toBeVisible({ timeout: 120_000 })

    const heapMb = await h.app.evaluate(() => {
      process.getBuiltinModule('node:v8').setFlagsFromString('--expose-gc')
      ;(process.getBuiltinModule('node:vm').runInNewContext('gc') as () => void)()
      return process.memoryUsage().heapUsed / 1048576
    })
    // Idle CPU over a window in which nothing calls into main: the check reads only the process handle.
    const cpuBefore = await h.app.evaluate(() => { const u = process.cpuUsage(); return { at: Date.now(), us: u.user + u.system } })
    await expectStays(() => h.app.process().exitCode === null, IDLE_WINDOW_MS, 'main running while idle')
    const after = await h.app.evaluate(({ app }) => {
      const u = process.cpuUsage()
      const rendererMb = Math.max(...app.getAppMetrics().filter((m) => m.type === 'Tab').map((m) => m.memory.workingSetSize / 1024))
      return { at: Date.now(), us: u.user + u.system, rendererMb, peakRssMb: process.resourceUsage().maxRSS / 1024 }
    })
    const idleCpuPercent = ((after.us - cpuBefore.us) / 1000 / (after.at - cpuBefore.at)) * 100
    const settled = { heapMb, idleCpuPercent, rendererMb: after.rendererMb, peakRssMb: after.peakRssMb }
    const kept = await h.app.evaluate((_e, path) => process.getBuiltinModule('node:fs').existsSync(path), image)
    Object.assign(results, settled, { imageKept: kept })
    process.stdout.write(`resource budget ${JSON.stringify(results)}\n`)
    writeFileSync(test.info().outputPath('resource-budget.json'), JSON.stringify(results, null, 2))

    expect.soft(settled.peakRssMb, 'main peak resident memory (MB)').toBeLessThan(PEAK_RSS_MB)
    expect.soft(settled.heapMb, 'main heap after GC (MB)').toBeLessThan(SETTLED_HEAP_MB)
    expect.soft(settled.idleCpuPercent, 'main CPU while idle (% of a core)').toBeLessThan(IDLE_CPU_PERCENT)
    expect.soft(settled.rendererMb, 'renderer working set (MB)').toBeLessThan(RENDERER_MB)
    expect(kept, 'an image only a transcript over 512 MB names is kept').toBe(true)
  } finally {
    await h.close()
    rmSync(lib, { recursive: true, force: true })
  }
})
