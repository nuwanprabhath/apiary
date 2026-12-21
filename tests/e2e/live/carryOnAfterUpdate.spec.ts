import { test, expect } from '@playwright/test'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expectStays, launchApiary, importAll, relaunchApiary, relaunchApiaryAfterSignal, type Harness } from '../helpers'

/**
 * Sessions carry on after an update, against real `claude --model claude-haiku-5-5` sessions in
 * each state an update can cut off. Five sessions in a trusted scratch folder are put in these
 * states:
 * - S1: mid-turn, in a foreground `sleep`;
 * - S2: running a background shell task;
 * - S3: running a background subagent;
 * - S4: waiting on a permission prompt;
 * - S5: idle.
 *
 * Then:
 * (a) Restart on the update banner, and a normal quit: S1–S4 each get an `[Apiary update]` note
 *     and answer it; S5 gets nothing.
 * (b) The banner, then SIGTERM, which is what `apiary --update` sends: the shutdown snapshot still
 *     runs, and S2 is carried on.
 * (c) A SIGKILL with the crash setting off: nothing is resumed.
 * (d) A SIGKILL with the crash setting on: S2 gets an `[Apiary restart]` note.
 *
 * The run is opt-in (`APIARY_LIVE_CLAUDE=1`, macOS). It spends real tokens and writes five short
 * sessions into the real `~/.claude/projects`, which it removes afterwards. The folder is the one
 * `haikuSessions.spec.ts` uses, which `claude` already trusts, so no trust prompt appears.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1' && process.platform === 'darwin'
const MODEL = 'claude-haiku-5-5'
const CLAUDE_ROOT = join(homedir(), '.claude')
const run = promisify(execFile)
const evidence: string[] = []
const note = (line: string): void => { evidence.push(`${new Date().toISOString()} ${line}`) }

interface Block { type?: string; text?: string; name?: string; id?: string; tool_use_id?: string; input?: Record<string, unknown> }
interface Entry { type?: string; message?: { content?: unknown } }

function transcriptOf(sessionId: string): string {
  for (const dir of readdirSync(join(CLAUDE_ROOT, 'projects'))) {
    const file = join(CLAUDE_ROOT, 'projects', dir, `${sessionId}.jsonl`)
    if (existsSync(file)) return file
  }
  throw new Error(`no transcript for ${sessionId}`)
}

function entries(id: string): Entry[] {
  return readFileSync(transcriptOf(id), 'utf8').split('\n').flatMap((l) => {
    if (l.trim() === '') return []
    try { return [JSON.parse(l) as Entry] } catch { return [] }
  })
}

const blocksOf = (e: Entry): Block[] => {
  const c = e.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c as Block[] : []
}

/** Every user text in order (notes arrive as user messages). */
const userTexts = (id: string): string[] => entries(id).filter((e) => e.type === 'user').flatMap((e) => blocksOf(e).filter((b) => b.type === 'text').map((b) => b.text ?? ''))
const assistantTexts = (id: string): string[] => entries(id).filter((e) => e.type === 'assistant').flatMap((e) => blocksOf(e).filter((b) => b.type === 'text').map((b) => b.text ?? ''))

/** Notes starting with `prefix`, and whether claude wrote an answer after the last one. */
function notes(id: string, prefix: string): { count: number; answered: boolean } {
  const es = entries(id)
  let last = -1
  let count = 0
  es.forEach((e, i) => { if (e.type === 'user' && blocksOf(e).some((b) => (b.text ?? '').includes(prefix))) { count++; last = i } })
  const answered = last !== -1 && es.slice(last + 1).some((e) => e.type === 'assistant' && blocksOf(e).some((b) => b.type === 'text' && (b.text ?? '').trim() !== ''))
  return { count, answered }
}

if (LIVE) defineLive()

function defineLive(): void {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(900_000)
  let h: Harness
  const lab = join(tmpdir(), 'apiary-live-lab')
  const ids: Record<'S1' | 'S2' | 'S3' | 'S4' | 'S5', string> = { S1: '', S2: '', S3: '', S4: '', S5: '' }
  const userData = (): string => join(h.home, 'userdata')
  const workLog = (): unknown => {
    const f = join(userData(), 'interrupted-work.json')
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as unknown : null
  }
  interface Logged { id: string; midTurn: boolean; tasks: Array<{ kind: string }>; question: string | null }
  /** What Apiary's own work log says each session is doing, by id. */
  const logged = (): Map<string, Logged> => new Map(((workLog() as { log?: { entries?: Logged[] } } | null)?.log?.entries ?? []).map((e) => [e.id, e]))

  const send = async (id: string, text: string): Promise<void> => {
    await h.page.evaluate(async ({ id, text }) => {
      await window.apiary.resume(id as never, null)
      await window.apiary.sendPrompt(id as never, text)
    }, { id, text })
  }

  /** Starts S2's background `sleep` again and waits until claude has said it started. */
  const backgroundAgain = async (tag: string): Promise<void> => {
    await send(ids.S2, `Use the Bash tool with run_in_background set to true to run exactly: sleep 900; echo ${tag}-DONE . Then reply with just the word ${tag}-STARTED and end your turn.`)
    await expect.poll(() => assistantTexts(ids.S2).some((t) => t.includes(`${tag}-STARTED`)), { timeout: 180_000, intervals: [2000] }).toBe(true)
  }

  const bannerRestart = async (): Promise<void> => {
    await h.page.getByTestId('update-restart-installed').click({ timeout: 60_000 })
    await expect.poll(() => existsSync(join(userData(), 'restart-reason.json')), { timeout: 10_000 }).toBe(true)
    note(`restart-reason.json: ${readFileSync(join(userData(), 'restart-reason.json'), 'utf8').trim()}`)
  }

  test.beforeAll(async () => {
    mkdirSync(join(lab, '.claude'), { recursive: true })
    // The waiting state needs Write to ask, whatever the user's own permission mode allows; the
    // sleeps (S1, S2, S3's subagent) must not ask.
    writeFileSync(join(lab, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: ['Bash(sleep:*)', 'Bash(echo:*)'], ask: ['Write'] } }))
    const made = await Promise.all(Object.keys(ids).map(async (k) => {
      const { stdout } = await run('claude', ['-p', '--model', MODEL, '--output-format', 'json', `You are session ${k}. Reply with the word READY`], { cwd: lab, timeout: 180_000 })
      return [k, (JSON.parse(stdout) as { session_id: string }).session_id] as const
    }))
    for (const [k, id] of made) ids[k as keyof typeof ids] = id
    note(`sessions: ${JSON.stringify(ids)}`)
    const haiku = join(lab, 'claude-haiku.sh')
    writeFileSync(haiku, `#!/bin/sh\nexec claude --model ${MODEL} "$@"\n`)
    chmodSync(haiku, 0o755)
    h = await launchApiary({
      configRoot: CLAUDE_ROOT, claudeBin: null, fakeUpdate: '9.9.9', updateMode: 'installed',
      settings: { claudeBin: haiku, diagnosticsEnabled: true },
    })
    await importAll(h.page)
  })

  test.afterAll(async () => {
    for (const [k, id] of Object.entries(ids)) {
      try { writeFileSync(test.info().outputPath(`${k}.jsonl`), readFileSync(transcriptOf(id))) } catch { /* never written */ }
    }
    writeFileSync(test.info().outputPath('evidence.txt'), `${evidence.join('\n')}\n`)
    console.warn(evidence.join('\n'))
    await h.close()
    for (const id of Object.values(ids)) {
      if (id === '') continue
      try {
        const file = transcriptOf(id)
        rmSync(file, { force: true })
        rmSync(file.replace(/\.jsonl$/, ''), { recursive: true, force: true })
      } catch { /* never written */ }
    }
    rmSync(join(lab, '.claude', 'settings.local.json'), { force: true })
    rmSync(join(lab, 'claude-haiku.sh'), { force: true })
    rmSync(join(lab, 's4-note.txt'), { force: true })
  })

  test('(a) an update restart wakes the sessions it cut off and leaves the idle one alone', async () => {
    await send(ids.S1, 'Use the Bash tool, in the foreground (not in the background), to run exactly: sleep 900; echo S1-DONE . Then tell me what it printed.')
    await send(ids.S2, 'Use the Bash tool with run_in_background set to true to run exactly: sleep 900; echo S2-DONE . Then reply with just the word S2-STARTED and end your turn.')
    await send(ids.S3, 'Use the Agent tool with run_in_background set to true to start a general-purpose subagent with this task: "Use the Bash tool in the foreground (never with run_in_background) to run exactly: sleep 900; echo S3-SUB-DONE . Wait for it to finish, then report what it printed." Then reply with just the word S3-LAUNCHED and end your turn.')
    await send(ids.S4, 'Use the Write tool to create a file named s4-note.txt containing the word hello.')
    // S5 is opened and left alone: a live, idle claude.
    await h.page.evaluate(async ({ id }) => { await window.apiary.resume(id as never, null) }, { id: ids.S5 })
    // Each state as Apiary's work log (taken every 10 s) classifies it.
    const reached = (): string => {
      const l = logged()
      return JSON.stringify({
        S1: l.get(ids.S1)?.midTurn === true,
        S2: l.get(ids.S2)?.tasks.some((t) => t.kind === 'shell') === true,
        S3: l.get(ids.S3)?.tasks.some((t) => t.kind === 'agent') === true,
        S4: l.get(ids.S4)?.question !== null && l.has(ids.S4),
        S5: !l.has(ids.S5),
      })
    }
    await expect.poll(reached, { timeout: 240_000, intervals: [3000] }).toBe(JSON.stringify({ S1: true, S2: true, S3: true, S4: true, S5: true }))
    note(`work log before (a): ${JSON.stringify(workLog())}`)

    await bannerRestart()
    await relaunchApiary(h)
    for (const k of ['S1', 'S2', 'S3', 'S4'] as const) {
      await expect.poll(() => notes(ids[k], '[Apiary update]'), { timeout: 240_000, intervals: [3000] }).toEqual({ count: 1, answered: true })
      const n = userTexts(ids[k]).filter((t) => t.includes('[Apiary update]')).at(-1) ?? ''
      note(`(a) ${k} note:\n${n}\n(a) ${k} answer: ${(assistantTexts(ids[k]).at(-1) ?? '').slice(0, 400)}`)
    }
    await expectStays(() => notes(ids.S5, '[Apiary').count === 0, 20_000, 'no note to the idle session')
    note('(a) S5 got no note')
  })

  test('(b) a SIGTERM after the update reason, as `apiary --update` does, still carries S2 on', async () => {
    await backgroundAgain('S2B')
    await expect.poll(() => JSON.stringify(workLog()).includes(ids.S2), { timeout: 30_000, intervals: [2000] }).toBe(true)
    await bannerRestart()
    await relaunchApiaryAfterSignal(h, 'SIGTERM')
    await expect.poll(() => notes(ids.S2, '[Apiary update]'), { timeout: 180_000, intervals: [3000] }).toEqual({ count: 2, answered: true })
    note(`(b) S2 note:\n${userTexts(ids.S2).filter((t) => t.includes('[Apiary update]')).at(-1) ?? ''}`)
  })

  test('(c) a crash with the crash setting off resumes nothing', async () => {
    await backgroundAgain('S2C')
    // No shutdown snapshot on a SIGKILL: the 10 s timer must already have the task.
    await expect.poll(() => JSON.stringify(workLog()).includes('S2C'), { timeout: 30_000, intervals: [2000] }).toBe(true)
    const before = notes(ids.S2, '[Apiary').count
    await relaunchApiaryAfterSignal(h, 'SIGKILL')
    await expectStays(() => notes(ids.S2, '[Apiary').count === before, 45_000, 'no note after a crash with the setting off')
    note('(c) nothing resumed after the crash')
  })

  test('(d) a crash with the crash setting on carries S2 on with a restart note', async () => {
    await h.page.evaluate(async () => { await window.apiary.settingsSet({ ...await window.apiary.settingsGet(), updateResumeAfterCrash: true }) })
    await backgroundAgain('S2D')
    await expect.poll(() => JSON.stringify(workLog()).includes('S2D'), { timeout: 30_000, intervals: [2000] }).toBe(true)
    await relaunchApiaryAfterSignal(h, 'SIGKILL')
    await expect.poll(() => notes(ids.S2, '[Apiary restart]'), { timeout: 180_000, intervals: [3000] }).toEqual({ count: 1, answered: true })
    note(`(d) S2 note:\n${userTexts(ids.S2).filter((t) => t.includes('[Apiary restart]')).at(-1) ?? ''}`)
  })
}
