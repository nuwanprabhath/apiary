import { describe, expect, it } from 'vitest'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { autoContinueFooter, autoContinueOf } from '@shared/autoContinue'
import { AutoContinue, lastLimitHit } from '../../../src/main/schedule/autoContinue'
import { sessionOfFile } from '../../../src/main/app/scheduleContainer'

const SESSION = asSessionId('11111111-1111-1111-1111-111111111111')
const MINUTE = 60_000

const limitLine = (text: string, at: string): string => JSON.stringify({
  type: 'assistant', timestamp: at, isApiErrorMessage: true, error: 'rate_limit',
  message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }] },
})
const userLine = (text: string, at: string): string => JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content: text } })
const toolResultLine = (at: string): string => JSON.stringify({
  type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] },
})

/** As Claude Code 2.1.358 records a background command's end: a user entry, not `isMeta`. */
const taskEndedLine = (at: string): string => JSON.stringify({
  type: 'user', timestamp: at, origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system',
  message: { role: 'user', content: '<task-notification>\n<task-id>b6x4dvsja</task-id>\n<status>completed</status>\n</task-notification>' },
})
const replyLine = (at: string): string => JSON.stringify({
  type: 'assistant', timestamp: at, message: { model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: 'On it.' }] },
})
/** What a terminal's claude (2.1.358) sends itself when the limit resets. */
const OWN_CONTINUE = JSON.stringify({
  type: 'user', isMeta: true, timestamp: '2026-12-17T04:30:37.000Z', origin: { kind: 'auto-continuation' },
  message: { role: 'user', content: 'Your claude.ai usage limit has reset. Continue the task you were working on when the limit was reached.' },
})

// 03:10Z is 13:40 in Adelaide (UTC+10:30 in December): the limit resets at 3pm there, 04:30Z.
const FIVE_HOUR = limitLine("You've hit your limit · resets 3pm (Australia/Adelaide)", '2026-12-17T03:10:00.000Z')
const FIVE_HOUR_RESET = Date.parse('2026-12-17T04:30:00Z')
const WEEKLY = limitLine("You've hit your weekly limit · resets Dec 19 at 9am (Australia/Adelaide)", '2026-12-17T03:10:00.000Z')
const WEEKLY_RESET = Date.parse('2026-12-18T22:30:00Z')
const NOW = Date.parse('2026-12-17T03:11:00Z')

describe('lastLimitHit', () => {
  it('reads the 5-hour and the weekly limit line, in the line\'s zone', () => {
    expect(lastLimitHit([userLine('go', '2026-12-17T03:00:00Z'), FIVE_HOUR].join('\n'))).toMatchObject({ resetsAt: FIVE_HOUR_RESET, answered: false })
    expect(lastLimitHit(WEEKLY)).toMatchObject({ resetsAt: WEEKLY_RESET, answered: false })
  })

  it('says the hit was answered once the person wrote after it, but not for a tool result', () => {
    expect(lastLimitHit([FIVE_HOUR, userLine('hello', '2026-12-17T03:12:00Z')].join('\n'))?.answered).toBe(true)
    expect(lastLimitHit([FIVE_HOUR, toolResultLine('2026-12-17T03:12:00Z')].join('\n'))?.answered).toBe(false)
  })

  it('is not answered by what Claude Code writes as the person: a task that ended, a slash command', () => {
    const notes = [
      taskEndedLine('2026-12-17T03:12:00Z'),
      userLine('<task-notification>\n<task-id>b1</task-id>\n</task-notification>', '2026-12-17T03:12:00Z'),
      userLine('<command-name>/usage</command-name>', '2026-12-17T03:12:00Z'),
      userLine('<local-command-stdout>42%</local-command-stdout>', '2026-12-17T03:12:00Z'),
    ]
    expect(notes.filter((note) => lastLimitHit([FIVE_HOUR, note].join('\n'))?.answered !== false)).toEqual([])
  })

  it('is answered once Claude works again: its own continuation, or a reply', () => {
    expect(lastLimitHit([FIVE_HOUR, OWN_CONTINUE].join('\n'))?.answered).toBe(true)
    expect(lastLimitHit([FIVE_HOUR, replyLine('2026-12-17T03:12:00Z')].join('\n'))?.answered).toBe(true)
  })

  it('is null with no limit line', () => {
    expect(lastLimitHit(userLine('hi', '2026-12-17T03:00:00Z'))).toBeNull()
  })
})

function world(o: { enabled?: boolean; tail: string }) {
  const pending = new Map<SessionId, number>()
  const calls: string[] = []
  const state = { enabled: o.enabled ?? true, tail: o.tail }
  const auto = new AutoContinue({
    enabled: () => state.enabled,
    readTail: () => state.tail,
    now: () => NOW,
    schedules: {
      autoFor: (id) => (pending.has(id) ? { at: pending.get(id) ?? 0 } : undefined),
      autoSessions: () => [...pending.keys()],
      setAuto: async (id, text, at) => { calls.push(`set ${text} ${String(at)}`); pending.set(id, at) },
      cancelAuto: async (id) => { calls.push('cancel'); pending.delete(id) },
    },
  })
  return { auto, pending, calls, state }
}

describe('AutoContinue', () => {
  it('schedules "continue" two minutes after the limit resets', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.get(SESSION)).toBe(FIVE_HOUR_RESET + 2 * MINUTE)
    expect(w.calls).toEqual([`set continue ${String(FIVE_HOUR_RESET + 2 * MINUTE)}`])
  })

  it('replaces the pending one on a later hit, never adds another', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.state.tail = [FIVE_HOUR, userLine('more', '2026-12-17T03:10:30Z'), WEEKLY].join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(1)
    expect(w.pending.get(SESSION)).toBe(WEEKLY_RESET + 2 * MINUTE)
  })

  it('does nothing while auto continue is off for the session', async () => {
    const w = world({ tail: FIVE_HOUR, enabled: false })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
  })

  it('cancels when the person sends something before it fires', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.state.tail = [FIVE_HOUR, userLine('never mind', '2026-12-17T03:12:00Z')].join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
  })

  it('cancels when auto continue is turned off for the session, and when it is removed', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.state.enabled = false
    await w.auto.review()
    expect(w.pending.size).toBe(0)
    w.state.enabled = true
    w.pending.set(SESSION, 1)
    await w.auto.sessionRemoved(SESSION)
    expect(w.pending.size).toBe(0)
  })

  it('stays armed when a background command ends after the limit', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.state.tail = [FIVE_HOUR, taskEndedLine('2026-12-17T03:12:00Z')].join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.get(SESSION)).toBe(FIVE_HOUR_RESET + 2 * MINUTE)
  })

  it('arms again when the person writes and runs into the same limit', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    const asked = [FIVE_HOUR, userLine('one more thing', '2026-12-17T03:20:00Z')]
    w.state.tail = asked.join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
    w.state.tail = [...asked, limitLine("You've hit your limit · resets 3pm (Australia/Adelaide)", '2026-12-17T03:20:02.000Z')].join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.get(SESSION)).toBe(FIVE_HOUR_RESET + 2 * MINUTE)
  })

  it('stays cancelled when a background command runs into the limit again', async () => {
    const w = world({ tail: [userLine('go', '2026-12-17T03:00:00Z'), FIVE_HOUR].join('\n') })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.pending.clear()
    w.state.tail = [w.state.tail, taskEndedLine('2026-12-17T03:12:00Z'), limitLine("You've hit your limit · resets 3pm (Australia/Adelaide)", '2026-12-17T03:12:02.000Z')].join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
  })

  it('leaves the session to Claude Code once that has continued it', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.state.tail = [FIVE_HOUR, OWN_CONTINUE].join('\n')
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
  })

  it('does not arm again for a hit it already handled (a cancelled one stays cancelled)', async () => {
    const w = world({ tail: FIVE_HOUR })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    w.pending.clear()
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
  })

  it('tries a hit again when the schedule could not be saved (a session not listed yet)', async () => {
    const w = world({ tail: FIVE_HOUR })
    let refuse = true
    const setAuto = async (id: SessionId, _text: string, at: number): Promise<void> => {
      if (refuse) throw new Error('Unknown session')
      w.pending.set(id, at)
    }
    const auto = new AutoContinue({
      enabled: () => true, readTail: () => FIVE_HOUR, now: () => NOW,
      schedules: { autoFor: () => undefined, autoSessions: () => [], setAuto, cancelAuto: async () => undefined },
    })
    await auto.transcriptChanged(SESSION, '/f.jsonl')
    refuse = false
    await auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.get(SESSION)).toBe(FIVE_HOUR_RESET + 2 * MINUTE)
  })

  it('leaves a reset already long past alone', async () => {
    const w = world({ tail: limitLine("You've hit your limit · resets 3am (UTC)", '2026-12-17T02:00:00.000Z') })
    await w.auto.transcriptChanged(SESSION, '/f.jsonl')
    expect(w.pending.size).toBe(0)
  })
})

describe('sessionOfFile', () => {
  it('names the session of a session file, never of a subagent\'s file or another file', () => {
    expect(sessionOfFile(`/h/.claude/projects/-w-a/${SESSION}.jsonl`)).toBe(SESSION)
    expect(sessionOfFile(`/h/.claude/projects/-w-a/${SESSION}/subagents/${SESSION}.jsonl`)).toBeNull()
    expect(sessionOfFile('/h/.claude/projects/-w-a/notes.jsonl')).toBeNull()
  })
})

describe('autoContinueOf', () => {
  it('follows the global setting when the chat has no choice of its own', () => {
    expect(autoContinueOf(undefined, true)).toEqual({ on: true, source: 'global' })
    expect(autoContinueOf(undefined, false)).toEqual({ on: false, source: 'global' })
    expect(autoContinueOf(true, false)).toEqual({ on: true, source: 'chat' })
    expect(autoContinueOf(false, true)).toEqual({ on: false, source: 'chat' })
  })

  it('words the footer for each state', () => {
    expect(autoContinueFooter(autoContinueOf(undefined, true))).toBe('Auto continue: On — all chats (Settings)')
    expect(autoContinueFooter(autoContinueOf(true, false))).toBe('Auto continue: On — this chat only')
    expect(autoContinueFooter(autoContinueOf(false, true))).toBe('Auto continue: Off — this chat only')
    expect(autoContinueFooter(autoContinueOf(undefined, false))).toBe('Auto continue: Off — all chats')
  })
})
