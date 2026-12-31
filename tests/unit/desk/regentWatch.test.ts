import { WRONG_PART } from '@shared/answerPart'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { regentWatchWith, SILENT_AFTER_MS, WATCH_POSTS_PER_DAY } from '../../../src/main/desk/regentWatch'
import { stays } from '../../fixtures/stays'
import { deskWorld } from './deskWorld'

const EVERY = 60_000
let now = 0
const watch = regentWatchWith({ now: () => now, everyMs: EVERY })

beforeEach(() => { now = 1_000_000; vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }) })
afterEach(() => { vi.useRealTimers() })

const refusal = (text: string, novel = true) => ({ residentId: 'r1', tool: 'mcp__apiary__offer', text, novel, recovered: false })

describe('Apiary watches Regent while the person is on holiday', () => {
  it('posts a new kind of refused call once, top-level, naming the tool and the wording; nothing while not on holiday', async () => {
    const w = await deskWorld()
    const stop = watch(w.parts)
    w.refused(refusal('offer says: summary is required'))
    expect(w.slack.posts()).toEqual([])
    w.away.holiday = true
    w.refused(refusal('<tool_use_error>offer says: importance 7 is not one of minor</tool_use_error>'))
    w.refused(refusal('offer says: importance 7 is not one of minor', false))
    w.refused({ ...refusal('anything'), residentId: 'mr-desk' })
    await expect.poll(() => w.slack.posts()).toHaveLength(1)
    const post = w.slack.posts()[0]
    expect(post?.thread).toBeNull()
    expect(post?.text).toContain('Apiary here, about Regent:')
    expect(post?.text).toContain('`offer`')
    expect(post?.text).toContain('`offer says: importance 7 is not one of minor`')
    stop()
  })

  it('says nothing of a call Regent put right in the same turn, but does when a later one stays refused', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    const send = { ...refusal('Unknown session id: a0c3ffac'), tool: 'mcp__apiary__send_to_session' }
    w.refused({ ...send, recovered: true })
    w.refused({ ...refusal(`${WRONG_PART}No key in the answer is named nope.`), tool: 'mcp__apiary__gitlab_read', recovered: true })
    w.refused({ ...refusal('That path is not one gitlab_read may read.'), tool: 'mcp__apiary__gitlab_read', recovered: true })
    await expect.poll(() => w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('`gitlab_read` came back refused')])
    w.refused({ ...send, novel: false })
    await expect.poll(() => w.slack.posts()).toHaveLength(2)
    expect(w.slack.posts()[1]?.text).toContain('it did not get it to work in that turn: `Unknown session id: a0c3ffac`.')
    stop()
  })

  it('quotes the refusal as written, ids and numbers intact, with one full stop', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    w.refused(refusal('<tool_use_error>No waiting check-back f698e4bf-f5ea-4db0-a217-3ef4e0844940: nothing was set.</tool_use_error>'))
    await expect.poll(() => w.slack.posts()).toHaveLength(1)
    const text = w.slack.posts()[0]?.text ?? ''
    expect(text).toContain('`No waiting check-back f698e4bf-f5ea-4db0-a217-3ef4e0844940: nothing was set`.')
    expect(text).not.toContain('#')
    expect(text).not.toContain('..')
    stop()
  })

  it('says nothing of a command that ran and answered with an exit code, but does of one that could not run', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    const bash = (text: string): void => { w.refused({ ...refusal(text), tool: 'Bash' }) }
    bash('Exit code 1\n2026-12-22T06:32:23 the log it asked for')
    bash('Exit code 2')
    bash('Exit code 127\n/bin/bash: line 1: glab: command not found')
    bash('Permission to use Bash has been denied.')
    await expect.poll(() => w.slack.posts()).toHaveLength(2)
    expect(w.slack.posts().map((p) => p.text)).toEqual([
      expect.stringContaining('`Exit code 127: /bin/bash: line 1: glab: command not found`'),
      expect.stringContaining('`Permission to use Bash has been denied`'),
    ])
    stop()
  })

  it('says nothing of the turn guard refusing the shell: Regent has other ways, and the rule is meant', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    const guard = join(__dirname, '../../../resources/residents/regent/turn-guard.mjs')
    const dir = mkdtempSync(join(tmpdir(), 'apiary-guard-'))
    for (const origin of ['note', 'proactive']) {
      writeFileSync(join(dir, 'turn.json'), JSON.stringify({ origin }))
      const said = JSON.parse(execFileSync(process.execPath, [guard, join(dir, 'turn.json')], { input: '{"tool_name":"Bash","tool_input":{}}', encoding: 'utf8' })) as { hookSpecificOutput: { permissionDecisionReason: string } }
      w.refused({ ...refusal(`PreToolUse:Bash hook error: ${said.hookSpecificOutput.permissionDecisionReason}`), tool: 'Bash' })
    }
    w.refused(refusal('something else'))
    await expect.poll(() => w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('something else')])
    rmSync(dir, { recursive: true })
    stop()
  })

  it('says a setup problem once, and a Regent that has had work for hours without finishing a turn, until a turn ends', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    w.regent.setupNeeded = 'node was not found'
    vi.advanceTimersByTime(EVERY * 3)
    await expect.poll(() => w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('it cannot work: `node was not found`')])
    w.regent.setupNeeded = null
    w.regent.busy = true
    now += SILENT_AFTER_MS
    vi.advanceTimersByTime(EVERY * 3)
    await expect.poll(() => w.slack.posts()).toHaveLength(2)
    expect(w.slack.posts()[1]?.text).toContain('has had work for 6 hours without finishing a turn')
    w.turnEnded({ residentId: 'r1', text: 'done', origin: 'cycle' })
    vi.advanceTimersByTime(EVERY)
    w.regent.busy = false
    now += SILENT_AFTER_MS
    vi.advanceTimersByTime(EVERY)
    await stays(() => w.slack.posts().length === 2, 150, 'no post once the turn ended')
    stop()
  })

  it('says nothing of a quiet day: hours with nothing to do are not silence, and work that then comes is counted from when it came', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    now += SILENT_AFTER_MS * 2
    vi.advanceTimersByTime(EVERY * 3)
    w.regent.busy = true
    now += SILENT_AFTER_MS - EVERY * 10
    vi.advanceTimersByTime(EVERY * 3)
    await stays(() => w.slack.posts().length === 0, 150, 'no post for an idle Regent, nor before 6 hours of work')
    now += EVERY * 10
    vi.advanceTimersByTime(EVERY)
    await expect.poll(() => w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('has had work for 6 hours without finishing a turn')])
    stop()
  })

  it('counts no silence while Regent is off duty, even kept awake by an open Slack task, and counts again from when duty starts', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    w.regent.busy = true
    w.regent.onDuty = false
    now += SILENT_AFTER_MS * 2
    vi.advanceTimersByTime(EVERY * 3)
    w.regent.onDuty = true
    now += SILENT_AFTER_MS - EVERY * 10
    vi.advanceTimersByTime(EVERY * 3)
    await stays(() => w.slack.posts().length === 0, 150, 'no post for a weekend off duty, nor before 6 on-duty hours')
    now += EVERY * 10
    vi.advanceTimersByTime(EVERY)
    await expect.poll(() => w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('has had work for 6 hours without finishing a turn')])
    stop()
  })

  it('posts at most a few lines a day, however many ways Regent fails', async () => {
    const w = await deskWorld()
    w.away.holiday = true
    const stop = watch(w.parts)
    for (let i = 0; i < WATCH_POSTS_PER_DAY + 3; i++) w.refused(refusal(`kind ${'x'.repeat(i)}`))
    await expect.poll(() => w.slack.posts()).toHaveLength(WATCH_POSTS_PER_DAY)
    now += 24 * 3_600_000
    w.refused(refusal('a new day'))
    await expect.poll(() => w.slack.posts()).toHaveLength(WATCH_POSTS_PER_DAY + 1)
    stop()
  })
})
