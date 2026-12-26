// Benchmarks of Apiary's real main-process modules under plain Node, one scenario per process
// (scripts/bench/mainStress.mjs bundles and runs this), so RSS and heap figures are not polluted.
// Environment: APIARY_STRESS_DIR (the per-run temp folder), APIARY_STRESS_EMIT (emitOutput.mjs),
// APIARY_STRESS_SIZE ('full' or 'smoke').
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { execFileSync } from 'node:child_process'
import { serialize } from 'node:v8'
import * as timers from 'node:timers/promises'
import { TranscriptReader } from '../../../src/main/transcript/transcriptReader'
import { SearchIndex } from '../../../src/main/search/searchIndex'
import { runIndexPass } from '../../../src/main/search/indexer'
import { TokenAggregator } from '../../../src/main/statusBar/claudeUsage/tokens'
import { KnowledgeService } from '../../../src/main/knowledge/knowledgeService'
import { ScreenBuffers } from '../../../src/main/pty/screen'
import { PtyManager } from '../../../src/main/pty/ptyManager'
import { PtyDataCoalescer } from '../../../src/main/terminals/ptyDataCoalescer'
import { WindowAttachments, type SendTarget } from '../../../src/main/windows/windowAttachments'
import { ActiveTabsService } from '../../../src/main/terminals/activeTabsService'
import { SessionWatcher } from '../../../src/main/sessions/sessionWatcher'
import { spawnLoginShell } from '../../../src/main/exec/spawnLoginShell'
import { unscopedIsolation } from '../../../src/main/exec/processIsolation'
import * as lineBufferModule from '../../../src/main/chat/lineBuffer'
import { IPC } from '@shared/ipc/contract'

declare const gc: () => void
const BENCH = process.env.APIARY_STRESS_DIR ?? ''
const EMIT = process.env.APIARY_STRESS_EMIT ?? ''
const SMOKE = process.env.APIARY_STRESS_SIZE === 'smoke'
const pick = <T>(full: T, smoke: T): T => (SMOKE ? smoke : full)
const nodeRequire = createRequire(__filename)
interface Entry { sessionId: string; file: string; bytes: number }
interface Manifest { projects: string; small: Entry[]; m20: Entry[]; m50: Entry[] }
const manifest = (): Manifest => JSON.parse(readFileSync(join(BENCH, 'lib/manifest.json'), 'utf8')) as Manifest
const all = (m: Manifest): Entry[] => [...m.m50, ...m.m20, ...m.small]
const nth = <T>(a: T[], i: number): T => {
  const v = a[i]
  if (v === undefined) throw new Error('the library is smaller than the scenario needs')
  return v
}
const mb = (n: number): number => Math.round((n / 1048576) * 10) / 10
const ms = (n: number): number => Math.round(n * 10) / 10
const sleep = (t: number): Promise<void> => timers.setTimeout(t)
const sh = (cmd: string): string => execFileSync('/bin/sh', ['-c', cmd]).toString().trim()
const fds = (): number => Number(sh(`lsof -p ${String(process.pid)} 2>/dev/null | wc -l`)) - 1
const children = (): number => Number(sh(`pgrep -P ${String(process.pid)} | wc -l`))
const heapNow = (): number => { gc(); gc(); return process.memoryUsage().heapUsed }
const alive = (pid: number): boolean => process.kill(pid, 0)
const aliveSafe = (pid: number): boolean => { try { return alive(pid) } catch (e: unknown) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }

/** Peak RSS/heap sampled every 20 ms plus event-loop delay, around `fn`. */
async function measure<T>(fn: () => Promise<T>) {
  const h = monitorEventLoopDelay({ resolution: 5 }); h.enable()
  let peakRss = 0, peakHeap = 0
  const sample = (): void => { const m = process.memoryUsage(); peakRss = Math.max(peakRss, m.rss); peakHeap = Math.max(peakHeap, m.heapUsed) }
  const timer = setInterval(sample, 20)
  // CPU counts every thread, the screen worker included; ELU is main's event loop alone.
  const cpu0 = process.cpuUsage(); const elu0 = performance.eventLoopUtilization(); const t0 = performance.now()
  const value = await fn()
  const wallMs = performance.now() - t0; const cpu = process.cpuUsage(cpu0); const elu = performance.eventLoopUtilization(elu0)
  sample(); clearInterval(timer); h.disable()
  return { value, wallMs: ms(wallMs), cpuMs: ms((cpu.user + cpu.system) / 1000), mainBusyMs: ms(elu.active), mainUtilization: ms(elu.utilization), peakRssMb: mb(peakRss), peakHeapMb: mb(peakHeap), eld: { p50: ms(h.percentile(50) / 1e6), p99: ms(h.percentile(99) / 1e6), max: ms(h.max / 1e6) } }
}

/** A synthetic Claude Code library under <BENCH>/lib/projects/<slug>/<uuid>.jsonl, and its manifest. */
function generateLibrary(): unknown {
  const SMALL = pick(590, 40), M20 = pick(6, 2), M50 = pick(4, 2)
  const bytes20 = pick(20, 1) * 1048576, bytes50 = pick(50, 2) * 1048576
  const root = join(BENCH, 'lib'); const projects = join(root, 'projects')
  let seed = 42
  const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
  const choose = <T>(a: T[]): T => nth(a, Math.floor(rnd() * a.length))
  const WORDS = 'deploy pipeline merge request worktree branch rebase indexer transcript session regent digest search query sqlite electron renderer preload contract handler coalescer terminal pty scrollback snapshot activity resident schedule playbook account privacy consent migration settings layout window tab chat stream protocol token usage limit memory pressure scope systemd oomd kill orphan watcher chokidar inotify descriptor flush backpressure latency throughput benchmark heap garbage collector'.split(' ')
  const sentence = (n: number): string => {
    const s: string[] = []
    for (let i = 0; i < n; i++) s.push(choose(WORDS))
    if (rnd() < 0.05) s.push(`!${String(Math.floor(rnd() * 3000))}`)
    if (rnd() < 0.05) s.push(`#${String(Math.floor(rnd() * 500))}`)
    return s.join(' ')
  }
  const uuid = (i: number): string => `${(i >>> 0).toString(16).padStart(8, '0')}-${(i & 0xffff).toString(16).padStart(4, '0')}-4000-8000-${Math.floor(rnd() * 2 ** 40).toString(16).padStart(12, '0')}`
  const now = Date.now()
  function* lines(sessionId: string, cwd: string, target: number): Generator<string> {
    let size = 0, k = 0
    let t = now - 20 * 86400_000 + Math.floor(rnd() * 15 * 86400_000)
    while (size < target) {
      k++; t += 1000 + Math.floor(rnd() * 20000)
      const ts = new Date(Math.min(t, now - 1000)).toISOString()
      const base = `"uuid":"${uuid(k)}","sessionId":"${sessionId}","cwd":${JSON.stringify(cwd)},"timestamp":"${ts}","gitBranch":"feature/x"`
      const r = rnd()
      let line: string
      if (r < 0.2) line = `{"type":"user",${base},"message":{"role":"user","content":${JSON.stringify(sentence(10 + Math.floor(rnd() * 60)))}}}`
      else if (r < 0.6) {
        const tool = rnd() < 0.6 ? `,{"type":"tool_use","id":"toolu_${String(k)}","name":"${choose(['Bash', 'Read', 'Edit', 'Grep'])}","input":{"command":${JSON.stringify(sentence(8))}}}` : ''
        line = `{"type":"assistant",${base},"requestId":"req_${String(k)}","message":{"id":"msg_${sessionId.slice(0, 8)}_${String(k)}","model":"${choose(['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'])}","role":"assistant","content":[{"type":"text","text":${JSON.stringify(sentence(20 + Math.floor(rnd() * 120)))}}${tool}],"usage":{"input_tokens":${String(Math.floor(rnd() * 5000))},"output_tokens":${String(Math.floor(rnd() * 2000))},"cache_read_input_tokens":${String(Math.floor(rnd() * 90000))},"cache_creation_input_tokens":${String(Math.floor(rnd() * 8000))}}}}`
      } else {
        const out = Array.from({ length: 10 + Math.floor(rnd() * 70) }, () => sentence(12)).join('\n')
        line = `{"type":"user",${base},"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_${String(k - 1)}","content":${JSON.stringify(out)}}]}}`
      }
      size += line.length + 1
      yield line
    }
  }
  function writeSession(i: number, target: number): Entry {
    const dir = join(projects, `-Users-bench-work-project-${String(i % 30)}`)
    mkdirSync(dir, { recursive: true })
    const sessionId = `${i.toString(16).padStart(8, '0')}-0000-4000-8000-${i.toString(16).padStart(12, '0')}`
    const file = join(dir, `${sessionId}.jsonl`)
    const fd = openSync(file, 'w')
    let buf: string[] = []; let held = 0
    for (const l of lines(sessionId, `/Users/bench/work/project-${String(i % 30)}`, target)) {
      buf.push(l); held += l.length
      if (held > 4 << 20) { writeSync(fd, buf.join('\n') + '\n'); buf = []; held = 0 }
    }
    if (buf.length > 0) writeSync(fd, buf.join('\n') + '\n')
    closeSync(fd)
    return { sessionId, file, bytes: target }
  }
  const m: Manifest = { projects, small: [], m20: [], m50: [] }
  let i = 0
  for (let n = 0; n < M50; n++) m.m50.push(writeSession(i++, bytes50))
  for (let n = 0; n < M20; n++) m.m20.push(writeSession(i++, bytes20))
  for (let n = 0; n < SMALL; n++) m.small.push(writeSession(i++, 20_000 + Math.floor(rnd() * 800_000)))
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(m))
  return { sessions: i }
}

/** Pids of processes whose command line holds `sleep <marker>`. */
const sleepers = (marker: string): number[] => {
  const out = sh(`pgrep -f "sleep ${marker}" || true`)
  return out === '' ? [] : out.split('\n').map(Number)
}

const scenarios: Record<string, () => Promise<unknown>> = {
  gen: () => Promise.resolve(generateLibrary()),

  /** The search DB under rounds of appends to the big sessions, with a reader connection open like the worker's. */
  async searchChurn() {
    const m = manifest(); const db = join(BENCH, 'search.db')
    const idx = new SearchIndex(db)
    const Database = nodeRequire('better-sqlite3') as new (f: string, o: object) => { prepare: (s: string) => { get: () => unknown }; pragma: (s: string, o: object) => number; close: () => void }
    const reader = new Database(db, { readonly: true })
    const sessions = all(m).map((e) => ({ sessionId: e.sessionId, file: e.file }))
    const size = (f: string): number => (existsSync(f) ? statSync(f).size : 0)
    const stats = (): unknown => { const pages = reader.pragma('page_count', { simple: true }); const free = reader.pragma('freelist_count', { simple: true }); return { dbMb: mb(size(db)), walMb: mb(size(`${db}-wal`)), freePct: Math.round((100 * free) / Math.max(1, pages)) } }
    const before = stats()
    const extra = readFileSync(nth(m.small, 2).file, 'utf8').slice(0, 1_000_000).replace(/\n[^\n]*$/, '\n')
    const passes: number[] = []
    const rounds = pick(30, 3)
    for (let r = 0; r < rounds; r++) {
      for (const e of [...m.m20, ...m.m50]) appendFileSync(e.file, extra)
      reader.prepare('SELECT count(*) FROM indexed').get()
      const t = performance.now(); await runIndexPass(idx, sessions); passes.push(ms(performance.now() - t))
    }
    const after = stats()
    reader.close(); idx.close()
    return { rounds, before, afterRounds: after, appendedMbPerRound: mb(extra.length * (m.m20.length + m.m50.length)), passMs: { first: passes[0], last: passes.at(-1), max: Math.max(...passes) } }
  },

  /** Descriptors across spawn/exit cycles: ptys that exit on their own, then ptys killed. */
  async fdCycles() {
    const pty = new PtyManager(); const out: unknown[] = [{ start: fds() }]
    const n = pick(20, 4)
    try {
      for (let round = 0; round < pick(3, 1); round++) {
        for (let i = 0; i < n; i++) pty.spawn({ id: `exit-${String(round)}-${String(i)}`, cwd: BENCH, command: 'exec sleep 1', tui: false })
        await sleep(pick(4000, 2500))
        const exited = fds()
        for (let i = 0; i < n; i++) pty.spawn({ id: `kill-${String(round)}-${String(i)}`, cwd: BENCH, command: 'exec sleep 60', tui: false })
        await sleep(pick(1500, 800)); await pty.killAll(); await sleep(pick(3000, 1500))
        out.push({ round, afterNaturalExit: exited, afterKillAll: fds() })
      }
    } finally { await pty.killAll() }
    const types = sh(`lsof -p ${String(process.pid)} | awk 'NR>1{print $5}' | sort | uniq -c`)
    return { ptysPerBatch: n, cycles: out, byType: types.split('\n').map((l) => l.trim()) }
  },

  /** Read-only timings on the real ~/.claude/projects: counts and times only, no content kept. */
  async real() {
    const projects = join(process.env.HOME ?? '', '.claude/projects')
    const base = heapNow()
    const agg = new TokenAggregator(projects)
    const cold = await measure(() => agg.compute())
    const retained = heapNow() - base
    // Before incremental totals: one object per message in `fileCache`; after: per-file `files` with `owned` keys.
    const inner = agg as unknown as { fileCache?: Map<string, { entries: unknown[] }>; files?: Map<string, { owned: Map<string, number> }> }
    const cache = inner.fileCache ?? inner.files ?? new Map()
    const entries = inner.fileCache !== undefined
      ? [...inner.fileCache.values()].reduce((s, f) => s + f.entries.length, 0)
      : [...(inner.files?.values() ?? [])].reduce((s, f) => s + f.owned.size, 0)
    const biggest = readdirSync(projects).flatMap((d) => (statSync(join(projects, d)).isDirectory() ? readdirSync(join(projects, d)).filter((f) => f.endsWith('.jsonl')).map((f) => join(projects, d, f)) : []))
      .map((f) => ({ f, size: statSync(f).size })).sort((a, b) => b.size - a.size).at(0)
    const r = new TranscriptReader()
    const index = biggest === undefined ? null : await measure(() => r.indexTranscript(biggest.f))
    const page = biggest === undefined ? null : await measure(() => r.readTranscriptPage(biggest.f))
    const reparse = biggest === undefined ? null : await measure(async () => { cache.delete(biggest.f); return agg.compute() })
    return { files: cache.size, usageEntries: entries, retainedHeapMb: mb(retained), cold: { ...cold, value: undefined }, biggestFileMb: mb(biggest?.size ?? 0), indexBiggest: index && { ...index, value: undefined, lines: index.value.offsets.length }, pageBiggest: page && { ...page, value: undefined }, tokenReparseOfBiggest: reparse && { ...reparse, value: undefined } }
  },

  /** Line-offset index, first page and a find scan of one big and one medium transcript. */
  async transcripts() {
    const m = manifest(); const out: Record<string, unknown> = {}
    for (const [label, e] of [['big', nth(m.m50, 0)], ['medium', nth(m.m20, 0)]] as const) {
      const r = new TranscriptReader(); const before = heapNow()
      const index = await measure(() => r.indexTranscript(e.file))
      const retained = heapNow() - before
      const page = await measure(() => r.readTranscriptPage(e.file))
      const find = await measure(() => r.findInTranscript(e.file, 'zz-not-there', null))
      out[label] = { fileMb: mb(e.bytes), lines: index.value.offsets.length, index: { ...index, value: undefined }, indexRetainedMb: mb(retained), page: { ...page, value: undefined, messages: page.value.messages.length, ipcBytes: serialize(page.value).length }, findChunk: { ...find, value: undefined, cursor: find.value.cursor } }
    }
    return out
  },

  /** The search indexer over the whole library, then an incremental pass after appends. */
  async search() {
    const m = manifest(); const db = join(BENCH, 'search.db')
    const idx = new SearchIndex(db)
    const sessions = all(m).map((e) => ({ sessionId: e.sessionId, file: e.file }))
    const totalBytes = sessions.reduce((s, e) => s + statSync(e.file).size, 0)
    const first = await measure(() => runIndexPass(idx, sessions))
    const dbBytes = statSync(db).size + (existsSync(`${db}-wal`) ? statSync(`${db}-wal`).size : 0)
    for (const e of [...m.m20, ...m.m50]) appendFileSync(e.file, readFileSync(nth(m.small, 0).file, 'utf8').slice(0, 200_000).replace(/\n[^\n]*$/, '\n'))
    const incremental = await measure(() => runIndexPass(idx, sessions))
    const unchanged = await measure(() => runIndexPass(idx, sessions))
    const query = await measure(() => Promise.resolve(idx.search('pipeline worktree')))
    const prefix = await measure(() => Promise.resolve(idx.search('pip')))
    const refs = await measure(() => Promise.resolve(idx.sessionsWithRefs([{ kind: 'mr', value: '1234' }] as never)))
    idx.close()
    return { sessions: sessions.length, libraryMb: mb(totalBytes), firstPass: { ...first, value: undefined, mbPerSec: ms(mb(totalBytes) / (first.wallMs / 1000)) }, dbMb: mb(dbBytes), incrementalAfterAppends: { ...incremental, value: undefined }, unchangedPass: { ...unchanged, value: undefined }, ftsQueryOnMainThread: { ...query, value: query.value.length }, prefixQuery: { ...prefix, value: prefix.value.length }, refsLookup: { ...refs, value: refs.value.length } }
  },

  /** The Claude-usage token totals: cold, unchanged, then after the active sessions grow. */
  async tokens() {
    const m = manifest(); const base = heapNow()
    const agg = new TokenAggregator(m.projects)
    const cold = await measure(() => agg.compute())
    const retained = heapNow() - base
    // Before incremental totals: one object per message in `fileCache`; after: per-file `files` with `owned` keys.
    const inner = agg as unknown as { fileCache?: Map<string, { entries: unknown[] }>; files?: Map<string, { owned: Map<string, number> }> }
    const cache = inner.fileCache ?? inner.files ?? new Map()
    const entries = inner.fileCache !== undefined
      ? [...inner.fileCache.values()].reduce((s, f) => s + f.entries.length, 0)
      : [...(inner.files?.values() ?? [])].reduce((s, f) => s + f.owned.size, 0)
    const unchanged = await measure(() => agg.compute())
    const grown = [...m.m20, ...m.m50.slice(0, 2)]
    for (const e of grown) appendFileSync(e.file, readFileSync(nth(m.small, 1).file, 'utf8').split('\n').slice(0, 3).join('\n') + '\n')
    const afterAppend = await measure(() => agg.compute())
    return { files: cache.size, usageEntries: entries, retainedHeapMb: mb(retained), bytesPerEntry: Math.round(retained / Math.max(1, entries)), cold: { ...cold, value: undefined }, unchanged: { ...unchanged, value: undefined }, afterAppendsOf3Lines: { sessions: grown.length, ...afterAppend, value: undefined } }
  },

  /** A resident's read_session on a big transcript (KnowledgeService.read). */
  async knowledgeRead() {
    const m = manifest(); const e = nth(m.m50, m.m50.length > 1 ? 1 : 0)
    const ks = new KnowledgeService({
      store: { getSession: () => ({ filePath: e.file }) as never, visibleSessions: () => [] },
      search: { search: () => Promise.resolve([]), sessionsWithRefs: () => [] },
      knowledge: { topic: () => null } as never,
      scheduled: {} as never,
    })
    const base = heapNow()
    const tail = await measure(() => ks.read(e.sessionId as never, { maxChars: 20_000 }))
    const query = await measure(() => ks.read(e.sessionId as never, { maxChars: 20_000, query: 'oomd scrollback' }))
    return { fileMb: mb(statSync(e.file).size), baselineHeapMb: mb(base), tail: { ...tail, value: tail.value?.length }, query: { ...query, value: query.value?.length } }
  },

  /** Live headless screens (1,000 lines of scrollback) fed TUI output. */
  async screens() {
    const sb = new ScreenBuffers(); const N = pick(20, 4); const base = heapNow()
    const bytes = pick(3_000_000, 600_000)
    const chunk = Array.from({ length: 400 }, (_, i) => `\x1b[38;5;${String(i % 200)}m● Bash(npm test -- tests/unit/x${String(i)}.test.ts)\x1b[0m\r\n  ⎿  ${'✓ passes a long line of output that fills the terminal width '.repeat(3)}\r\n`).join('')
    const fill = await measure(async () => {
      for (let p = 0; p < N; p++) { sb.resize(`p${String(p)}`, 200, 50); for (let k = 0; k < Math.ceil(bytes / chunk.length); k++) sb.write(`p${String(p)}`, chunk) }
      await Promise.all(Array.from({ length: N }, (_, p) => sb.snapshot(`p${String(p)}`)))
    })
    const retained = heapNow() - base
    const snap = await measure(() => sb.snapshot('p0'))
    const reads = await measure(() => { for (let p = 0; p < N; p++) { sb.read(`p${String(p)}`); sb.typedInput(`p${String(p)}`) } return Promise.resolve() })
    return { ptys: N, cols: 200, rows: 50, fill: { ...fill, value: undefined }, retainedHeapMb: mb(retained), perScreenMb: mb(retained / N), snapshot: { ...snap, value: undefined, bytes: snap.value?.data.length }, readAllScreensOnce: { ...reads, value: undefined } }
  },

  /** Real ptys streaming through PtyManager, the coalescer, flow control and two fake windows; activity read every 500 ms. */
  async ptyStress() {
    const N = Number(process.env.N ?? pick(20, 4)), SECONDS = pick(15, 4), RATE_KBPS = Number(process.env.RATE ?? 1024)
    const fdBase = fds()
    const pty = new PtyManager()
    const windows = new Map<number, SendTarget>()
    const att = new WindowAttachments((wc) => windows.get(wc) ?? null)
    let ipcBytes = 0, ipcMsgs = 0, serializeMs = 0
    for (const wc of [1, 2]) windows.set(wc, {
      isDestroyed: () => false,
      send: (_ch: string, ...args: unknown[]) => {
        const t = performance.now(); ipcBytes += serialize(args).length; serializeMs += performance.now() - t; ipcMsgs++
        const [id, data] = args as [string, string]
        setTimeout(() => { att.acknowledge(wc, id, data.length) }, 4)
      },
    })
    att.controlFlow({ pause: (id) => { pty.pauseOutput(id) }, resume: (id) => { pty.resumeOutput(id) } })
    const windowMs = Number(process.env.FLUSH_MS ?? 0)
    const co = new PtyDataCoalescer({ onFlush: (id, data) => { att.sendTo(id, IPC.ptyData, id as never, data) }, ...(windowMs > 0 ? { schedule: (cb: () => void) => { const t = setTimeout(cb, windowMs); return { cancel: () => { clearTimeout(t) } } } } : {}) })
    co.onFlushed((id, data) => { att.recordSent(id, data.length) })
    let rawBytes = 0, chunks = 0
    pty.onData((id, data) => { rawBytes += data.length; chunks++; co.push(id, data) })
    const ids = Array.from({ length: N }, (_, i) => `bench-${String(i)}`)
    const tabs = new ActiveTabsService({ tabs: { list: () => ids.map((id, i) => ({ windowNumber: 1 + (i % 2), key: id, view: 'terminal', label: id, ptyId: id })) as never }, pty, chats: { state: () => null }, transcripts: { backgroundTaskList: () => Promise.resolve([]) }, now: Date.now })
    let activityMs = 0, activityCalls = 0
    const activity = setInterval(() => { const t = performance.now(); void tabs.list().then(() => { activityMs += performance.now() - t; activityCalls++ }) }, 500)
    try {
      const r = await measure(async () => {
        for (const id of ids) { pty.spawn({ id, cwd: BENCH, command: `exec node ${EMIT} ${String(RATE_KBPS)} ${String(SECONDS)}`, cols: 160, rows: 45, tui: true }); for (const wc of [1, 2]) att.attach(wc, id) }
        await sleep(2500)
        const during = { fds: fds(), children: children() }
        await sleep((SECONDS - 1) * 1000)
        return during
      })
      clearInterval(activity)
      const kill = await measure(() => pty.killAll())
      await sleep(500)
      const after = { fds: fds(), children: children() }
      return { ptys: N, targetKBps: RATE_KBPS, seconds: SECONDS, flushMs: windowMs, run: { ...r, value: undefined }, fdsBefore: fdBase, during: r.value, after, rawMBps: ms(mb(rawBytes) / (r.wallMs / 1000)), chunksPerSec: Math.round(chunks / (r.wallMs / 1000)), ipcMsgsPerSec: Math.round(ipcMsgs / (r.wallMs / 1000)), ipcMBps: ms(mb(ipcBytes) / (r.wallMs / 1000)), serializeMsTotal: ms(serializeMs), activityList: { calls: activityCalls, meanMs: ms(activityMs / Math.max(1, activityCalls)) }, killAll: { ...kill, value: undefined } }
    } finally { clearInterval(activity); await pty.killAll(); co.dispose() }
  },

  /** What survives a kill: a tool in its own process group (as Claude Code starts each Bash call) and one in claude's group. */
  async orphans() {
    const tag = String(process.pid)
    const markers = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${tag}${String(n)}`)
    const script = (a: string, b: string, trapHup: boolean): string => `node -e "${trapHup ? "process.on('SIGHUP',()=>{});" : ''}const cp=require('child_process');cp.spawn('sleep',['${a}'],{detached:true,stdio:'ignore'}).unref();cp.spawn('sleep',['${b}'],{stdio:'ignore'});setInterval(()=>{},1000)"`
    const out: Record<string, unknown> = {}
    const pty = new PtyManager()
    const seen = new Set<number>()
    const watch = (marker: string): number[] => { const p = sleepers(marker); p.forEach((x) => seen.add(x)); return p }
    try {
      // `tui: true` is how a claude terminal is spawned; a plain shell (`tui: false`) keeps a job its user detached.
      const cases: [string, string, string, boolean, boolean][] = [
        ['ptyKillAndWait', nth(markers, 0), nth(markers, 1), false, true],
        ['ptyKillAndWaitIgnoresHup', nth(markers, 2), nth(markers, 3), true, true],
        ['plainShellNohupJob', nth(markers, 6), nth(markers, 7), false, false],
      ]
      for (const [name, a, b, trap, tui] of cases) {
        pty.spawn({ id: name, cwd: BENCH, command: `exec ${script(a, b, trap)}`, tui })
        await sleep(2500)
        const own = watch(a), same = watch(b)
        const result = await pty.killAndWait(name, 1500)
        await sleep(1000)
        out[name] = { killResult: result, ownGroupToolSurvived: own.some(aliveSafe), sameGroupToolSurvived: same.some(aliveSafe) }
      }
      const chat = spawnLoginShell({ command: { bin: 'node', flags: ['-e', `const cp=require('child_process');cp.spawn('sleep',['${nth(markers, 4)}'],{detached:true,stdio:'ignore'}).unref();cp.spawn('sleep',['${nth(markers, 5)}'],{stdio:'ignore'});setInterval(()=>{},1000)`], positional: [] }, cwd: BENCH, detached: true, stdin: 'ignore', envRules: null, isolate: { isolation: unscopedIsolation(), owner: { kind: 'chat', ref: 'bench' } } })
      await sleep(2500)
      const own = watch(nth(markers, 4)), same = watch(nth(markers, 5))
      await chat.stop(1500); await sleep(1000)
      out['spawnLoginShell.stop'] = { ownGroupToolSurvived: own.some(aliveSafe), sameGroupToolSurvived: same.some(aliveSafe) }
      return out
    } finally {
      await pty.killAll()
      for (const m of markers) for (const p of sleepers(m)) seen.add(p)
      for (const p of seen) if (aliveSafe(p)) process.kill(p, 'SIGKILL')
    }
  },

  /** A window that stops acknowledging (a crashed renderer never destroyed): does its pty's child stall? */
  async stall() {
    const pty = new PtyManager()
    try {
      const windows = new Map<number, SendTarget>([[7, { isDestroyed: () => false, send: () => { /* crashed: never acks */ } }]])
      const att = new WindowAttachments((wc) => windows.get(wc) ?? null)
      const flow: string[] = []
      att.controlFlow({ pause: (id) => { flow.push('pause'); pty.pauseOutput(id) }, resume: (id) => { flow.push('resume'); pty.resumeOutput(id) } })
      const co = new PtyDataCoalescer({ onFlush: (id, data) => { att.sendTo(id, IPC.ptyData, id as never, data) } })
      co.onFlushed((id, data) => { att.recordSent(id, data.length) })
      let read = 0
      pty.onData((id, data) => { read += data.length; co.push(id, data) })
      const progress = join(BENCH, 'stall-progress')
      writeFileSync(progress, '0')
      pty.spawn({ id: 'agent', cwd: BENCH, command: `exec node ${EMIT} 2048 ${String(pick(30, 8))} ${progress}`, tui: false })
      att.attach(7, 'agent')
      const sampleAt = async (t: number): Promise<{ t: number; mainReadKB: number; childWroteKB: number }> => { await sleep(t); return { t, mainReadKB: Math.round(read / 1024), childWroteKB: Math.round(Number(readFileSync(progress, 'utf8') || 0) / 1024) } }
      const s = [await sampleAt(pick(2000, 1000)), await sampleAt(pick(3000, 1000)), await sampleAt(pick(3000, 1000))]
      att.detachWindow(7)
      const afterDetach = await sampleAt(pick(2000, 1500))
      co.dispose()
      return { platformPausesReads: process.platform !== 'linux', flow, samplesWhileCrashedWindowAttached: s, afterDetachWindow: afterDetach }
    } finally { await pty.killAll() }
  },

  /** chokidar as SessionWatcher configures it: descriptors per watched transcript, and the cost of agents appending. */
  async watcher() {
    const m = manifest()
    const folders = pick(150, 20)
    const big = join(BENCH, 'watch3000')
    for (let d = 0; d < folders; d++) { const dir = join(big, `-proj-${String(d)}`); mkdirSync(dir, { recursive: true }); for (let f = 0; f < 20; f++) writeFileSync(join(dir, `${String(d)}-${String(f)}.jsonl`), '{}\n') }
    const out: Record<string, unknown> = { fdsBaseline: fds() }
    const settle = pick(6000, 2500)
    const ticks = pick(50, 10)
    for (const [label, dir, files] of [[`${String(m.small.length + m.m20.length + m.m50.length)} sessions / 30 folders`, m.projects, all(m).length], [`${String(folders * 20)} sessions / ${String(folders)} folders`, big, folders * 20]] as const) {
      let changes = 0
      const w = new SessionWatcher({ dir, onChange: (p) => { changes += p.length } })
      try {
        const start = await measure(async () => { w.start(); await sleep(settle) })
        const watchedFds = fds()
        const targets = dir === big ? readdirSync(join(big, '-proj-0')).slice(0, 20).map((f) => join(big, '-proj-0', f)) : all(m).slice(0, 20).map((e) => e.file)
        const churn = await measure(async () => { for (let t = 0; t < ticks; t++) { for (const f of targets) appendFileSync(f, '{"type":"progress"}\n'); await sleep(200) } await sleep(1500) })
        w.dispose(); await sleep(1500)
        out[label] = { files, fdsWhileWatching: watchedFds, fdsAfterDispose: fds(), start: { ...start, value: undefined }, twentyFilesAppendedAt5Hz: { seconds: ticks / 5, ...churn, value: undefined, changedPathsReported: changes } }
      } finally { w.dispose() }
    }
    return out
  },

  /** ChatSession.read's line buffering on one long stream-json line, against a scan that resumes where it stopped. */
  async chatLine() {
    const out: Record<string, unknown> = {}
    for (const sizeMb of pick([2, 8, 32], [1])) {
      const line = `{"type":"user","message":{"content":[{"type":"text","text":"${'x'.repeat(sizeMb * 1048576)}"}]}}\n`
      const chunks: string[] = []; for (let i = 0; i < line.length; i += 65536) chunks.push(line.slice(i, i + 65536))
      const current = await measure(async () => {
        let buffer = ''; let n = 0
        for (const chunk of chunks) {
          buffer += chunk
          let newline = buffer.indexOf('\n')
          while (newline >= 0) { JSON.parse(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); n++; newline = buffer.indexOf('\n') }
          await new Promise((r) => { setImmediate(r) })
        }
        return n
      })
      const resumed = await measure(async () => {
        const parts: string[] = []; let n = 0
        for (const chunk of chunks) {
          let from = 0
          let nl = chunk.indexOf('\n', from)
          while (nl >= 0) { parts.push(chunk.slice(from, nl)); JSON.parse(parts.join('')); parts.length = 0; from = nl + 1; n++; nl = chunk.indexOf('\n', from) }
          if (from < chunk.length) parts.push(chunk.slice(from))
          await new Promise((r) => { setImmediate(r) })
        }
        return n
      })
      // The app's own reader, where the tree has it (`current` above is the reader it replaced).
      const LineBuffer = (lineBufferModule as Record<string, unknown>).LineBuffer as (new () => { push(chunk: string): string[] }) | undefined
      const app = LineBuffer === undefined ? null : await measure(async () => {
        const buffer = new LineBuffer(); let n = 0
        for (const chunk of chunks) {
          for (const l of buffer.push(chunk)) { JSON.parse(l); n++ }
          await new Promise((r) => { setImmediate(r) })
        }
        return n
      })
      out[`${String(sizeMb)}MB line`] = { current: { ...current, value: undefined }, resumeScan: { ...resumed, value: undefined }, lineBuffer: app === null ? null : { ...app, value: undefined } }
    }
    return out
  },
}

const name = process.argv[2] ?? ''
const run = scenarios[name]
if (run === undefined) { process.stderr.write(`unknown scenario ${name}; one of ${Object.keys(scenarios).join(', ')}\n`); process.exit(2) }
void run().then((result) => { process.stdout.write(JSON.stringify({ scenario: name, size: SMOKE ? 'smoke' : 'full', node: process.version, result }, null, 1) + '\n'); process.exit(0) })
