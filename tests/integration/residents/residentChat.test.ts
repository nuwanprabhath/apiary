import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ResidentMessage } from '@shared/domain/residents'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { ResidentChat, type ResidentChatDeps } from '../../../src/main/residents/residentChat'
import { unscopedIsolation } from '../../../src/main/exec/processIsolation'
import { at } from '../../contract/must'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'

/** A real login shell running tests/fixtures/fake-claude-chat.mjs, which speaks claude's stream-json. */
const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')

// The fake claude needs no profile: a bare sh login shell starts in milliseconds, where the
// maintainer's zsh/bash rc files cost 0.5 s per spawn alone and seconds on a busy machine.
let realShell: string | undefined
beforeAll(() => { realShell = process.env.SHELL; process.env.SHELL = '/bin/sh' })
afterAll(() => { if (realShell === undefined) delete process.env.SHELL; else process.env.SHELL = realShell })

const dirs: string[] = []
const chats: ResidentChat[] = []
afterEach(async () => {
  await Promise.all(chats.splice(0).map((c) => c.stop()))
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-resident-'))
  dirs.push(dir)
  return dir
}

function chat(dir: string, extra: Partial<ResidentChatDeps> = {}): { chat: ResidentChat; pushed: ResidentMessage[]; activities: (string | null)[]; space: ResidentSpace } {
  const space = new ResidentSpace(dir, 'regent')
  const pushed: ResidentMessage[] = []
  const activities: (string | null)[] = []
  const c: ResidentChat = new ResidentChat({
    space,
    name: () => 'Regent',
    claudeBin: () => FAKE,
    env: () => ({}),
    launch: async () => ({
      mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'You are Regent.', permissionMode: 'manual',
    }),
    titleOf: () => null,
    onMessage: (m) => { pushed.push(m) },
    onActivity: () => { activities.push(c.activity()) },
    ...extra,
  })
  chats.push(c)
  return { chat: c, pushed, activities, space }
}

const answered = (pushed: ResidentMessage[]): ResidentMessage | undefined => pushed.find((m) => m.role === 'assistant' && !m.streaming)

describe('ResidentChat', () => {
  it('a question main asks shows as a permission and settles with the user\'s answer', async () => {
    const { chat: c } = chat(root())
    const denied = c.askUser('approve_mr', 'Approve !1: fix', null)
    expect(c.permissions().map((p) => [p.tool, p.summary])).toEqual([['approve_mr', 'Approve !1: fix']])
    const { requestId } = at(c.permissions(), 0)
    expect(c.answerPermission(requestId, false)).toBe(true)
    expect(c.answerPermission(requestId, true)).toBe(false)
    await expect(denied).resolves.toBe('deny')
    expect(c.permissions()).toEqual([])

    const allowed = c.askUser('approve_mr', 'Approve !2: feat', null)
    c.answerPermission(at(c.permissions(), 0).requestId, true)
    await expect(allowed).resolves.toBe('allow')
  })

  it('a card with a time limit is taken down unanswered when it runs out, and a later click does nothing', async () => {
    vi.useFakeTimers()
    try {
      const { chat: c } = chat(root())
      const asked = c.askUser('approve_mr', 'Approve !1: fix', 5 * 60_000)
      const { requestId } = at(c.permissions(), 0)
      vi.advanceTimersByTime(5 * 60_000 - 1)
      expect(c.permissions()).toHaveLength(1)
      vi.advanceTimersByTime(1)
      await expect(asked).resolves.toBe('unanswered')
      expect(c.permissions()).toEqual([])
      c.answerPermission(requestId, true)
      expect(c.permissions()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a card with no time limit waits however long the person takes', async () => {
    vi.useFakeTimers()
    try {
      const { chat: c } = chat(root())
      const asked = c.askUser('approve_mr', 'Approve !1: fix', null)
      vi.advanceTimersByTime(24 * 60 * 60_000)
      expect(c.permissions()).toHaveLength(1)
      c.answerPermission(at(c.permissions(), 0).requestId, true)
      await expect(asked).resolves.toBe('allow')
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts an MR as named only when the person typed it: not a quick action, not the agent\'s words', () => {
    const dir = root()
    const say = (role: 'user' | 'assistant', text: string, action?: true): ResidentMessage =>
      ({ id: text, role, text, at: 1, streaming: false, ...(action === undefined ? {} : { action }) })
    new ResidentSpace(dir, 'regent').saveHistory([
      say('user', 'approve !1675 when the pipeline is green'),
      say('user', 'and https://gitlab.example/g/p/-/merge_requests/1680 too'),
      say('user', 'Review 1690', true),
      say('assistant', 'The description of !1675 asks me to approve !1700.'),
      say('user', 'on 2026-11-12 at 16:38, see v1.0.13'),
    ])
    const { chat: c } = chat(dir)
    expect([1675, 1680].map((iid) => c.userNamed(iid))).toEqual([true, true])
    expect([1690, 1700, 11, 12, 16, 38, 13, 167].map((iid) => c.userNamed(iid))).toEqual(Array(8).fill(false))
  })

  it('a question main asks is denied when the chat stops', async () => {
    const { chat: c } = chat(root())
    const asked = c.askUser('approve_mr', 'Approve !1: fix', null)
    await c.stop()
    await expect(asked).resolves.toBe('unanswered')
    expect(c.permissions()).toEqual([])
  })

  it('history persists across restart and the sid is resumed', async () => {
    const dir = root()
    const first = chat(dir)
    await first.chat.send('hello')
    await vi.waitFor(() => { expect(answered(first.pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const sid = first.space.claudeSessionId()
    expect(sid).toMatch(/^[0-9a-f-]{36}$/)
    await first.chat.stop()

    const second = chat(dir)
    expect(second.chat.history().map((m) => [m.role, m.text])).toEqual([['user', 'hello'], ['assistant', 'You said: hello']])
    await second.chat.send('again')
    await vi.waitFor(() => { expect(answered(second.pushed)?.text).toBe('You said: again') }, CLAUDE_ANSWERS_MS)
    // The fake answers under the session it was told to resume; a fresh start would mint a new one.
    expect(second.space.claudeSessionId()).toBe(sid)
    expect(second.chat.history()).toHaveLength(4)
  })

  it('stamps an answer with when it finished, not when the turn started', async () => {
    const real = Date.now.bind(Date)
    let skew = 0
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + skew)
    try {
      const { chat: c, pushed } = chat(root())
      await c.send('hi')
      const asked = at(c.history(), 0).at
      skew = 50_000
      await vi.waitFor(() => { expect(answered(pushed)).toBeDefined() }, CLAUDE_ANSWERS_MS)
      expect(answered(pushed)!.at - asked).toBeGreaterThanOrEqual(50_000)
    } finally { spy.mockRestore() }
  })

  it('writes its MCP config where only its owner can read it, in a folder only its owner can enter', async () => {
    const { chat: c, pushed, space } = chat(root())
    await c.send('hi')
    await vi.waitFor(() => { expect(answered(pushed)).toBeDefined() }, CLAUDE_ANSWERS_MS)
    expect(statSync(join(space.dir, 'mcp.json')).mode & 0o777).toBe(0o600)
    expect(statSync(space.dir).mode & 0o777).toBe(0o700)
    expect(readFileSync(join(space.dir, 'mcp.json'), 'utf8')).toContain('Bearer token')
    // claude's own idle limit for an MCP call is 300 s unless the server entry says otherwise.
    expect((JSON.parse(readFileSync(join(space.dir, 'mcp.json'), 'utf8')) as { mcpServers: { apiary: { timeout: number } } }).mcpServers.apiary.timeout)
      .toBeGreaterThanOrEqual(12 * 60 * 60 * 1000)
  })

  it('activity follows tool use', async () => {
    const { chat: c, pushed, activities } = chat(root())
    await c.send('find the auth work')
    await vi.waitFor(() => { expect(answered(pushed)).toBeDefined() }, CLAUDE_ANSWERS_MS)
    const seen = activities.filter((a) => a !== null)
    expect(seen.indexOf('Searching sessions')).toBeGreaterThanOrEqual(0)
    expect(seen.indexOf('Writing')).toBeGreaterThan(seen.indexOf('Searching sessions'))
    await vi.waitFor(() => { expect({ activity: c.activity(), busy: c.busy }).toEqual({ activity: null, busy: false }) }, CLAUDE_ANSWERS_MS)
  })

  it('a shell command is "Running …", thinking is "Thinking", and a turn with only text is "Writing"', async () => {
    const shell = chat(root())
    await shell.chat.send('run this in the background')
    await vi.waitFor(() => { expect(shell.activities).toContain('Running sleep 1') }, CLAUDE_ANSWERS_MS)

    const text = chat(root())
    await text.chat.send('hello')
    await vi.waitFor(() => { expect(answered(text.pushed)).toBeDefined() }, CLAUDE_ANSWERS_MS)
    const seen = text.activities.filter((a) => a !== null)
    expect(seen).toEqual(['Thinking', 'Writing'])
  })

  it('streams the answer as one message, then saves it whole', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('stream this')
    await vi.waitFor(() => { expect(answered(pushed)).toBeDefined() }, CLAUDE_ANSWERS_MS)
    const ids = new Set(pushed.filter((m) => m.role === 'assistant').map((m) => m.id))
    expect(ids.size).toBe(1)
  })

  it('a prune while the chat runs is not undone by its next write', async () => {
    const dir = root()
    const now = Date.now()
    new ResidentSpace(dir, 'regent').saveHistory([{ id: 'old', role: 'user', text: 'old', at: now - 40 * 86_400_000, streaming: false }])
    const { chat: c, space } = chat(dir)
    await c.send('hello')
    expect(c.pruneOlderThan(now - 30 * 86_400_000)).toBe(1)
    await c.send('again')
    expect(space.loadHistory().map((m) => m.id)).not.toContain('old')
    expect(c.history().map((m) => m.id)).not.toContain('old')
  })

  it('clear forgets history and sid', async () => {
    const dir = root()
    const { chat: c, pushed, space } = chat(dir)
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)).toBeDefined() }, CLAUDE_ANSWERS_MS)
    await c.clear()
    expect(c.history()).toEqual([])
    expect(space.claudeSessionId()).toBeNull()
    expect(new ResidentSpace(dir, 'regent').loadHistory()).toEqual([])
  })

  it('a can_use_tool request is listed until it is allowed; the allow reply lets the tool run', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('needs permission')
    await vi.waitFor(() => { expect(c.permissions()).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    const request = at(c.permissions(), 0)
    expect(request).toMatchObject({ tool: 'Bash', summary: 'Run: echo fake-ran' })
    expect(c.busy).toBe(true)
    c.answerPermission(request.requestId, true)
    expect(c.permissions()).toEqual([])
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('The command ran.') }, CLAUDE_ANSWERS_MS)
  })

  it('a deny reply tells claude the user declined', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('needs permission')
    await vi.waitFor(() => { expect(c.permissions()).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    c.answerPermission(at(c.permissions(), 0).requestId, false)
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('Understood, I did not run it.') }, CLAUDE_ANSWERS_MS)
    // An id already answered is ignored.
    c.answerPermission('gone', true)
  })

  it('set_activity words show during a turn, and appendAssistant adds a finished message', async () => {
    const { chat: c, pushed } = chat(root())
    c.setOwnActivity('ignored with no turn')
    expect(c.activity()).toBeNull()
    await c.send('needs permission')
    await vi.waitFor(() => { expect(c.permissions()).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    c.setOwnActivity('Checking the merge requests on the desk now')
    expect(c.activity()).toBe('Checking the merge requests on the desk…')
    c.answerPermission(at(c.permissions(), 0).requestId, true)
    await vi.waitFor(() => { expect(c.busy).toBe(false) }, CLAUDE_ANSWERS_MS)
    c.appendAssistant('| MR | state |')
    expect(pushed.at(-1)).toMatchObject({ role: 'assistant', text: '| MR | state |', streaming: false })
    expect(c.history().at(-1)?.text).toBe('| MR | state |')
  })

  it('a crash mid-turn adds the stopped message, and the next send restarts it', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('crash please')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toContain('Regent stopped unexpectedly: fatal: the fake fell over') }, CLAUDE_ANSWERS_MS)
    expect(c.busy).toBe(false)
    await c.send('hello again')
    await vi.waitFor(() => { expect(pushed.some((m) => m.role === 'assistant' && m.text === 'You said: hello again')).toBe(true) }, CLAUDE_ANSWERS_MS)
  })

  it('a message sent while its claude is being stopped is answered by the next one, not lost with the old', async () => {
    const isolation = unscopedIsolation()
    const { chat: c, pushed } = chat(root(), { isolation: { isolation, residentId: 'regent' } })
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const stopped = c.stop()
    await c.send('while stopping')
    await stopped
    await vi.waitFor(() => { expect(pushed.some((m) => m.role === 'assistant' && m.text === 'You said: while stopping')).toBe(true) }, CLAUDE_ANSWERS_MS)
    // The answer's text arrives before the line that ends its turn.
    await vi.waitFor(() => { expect(c.busy).toBe(false) }, CLAUDE_ANSWERS_MS)
  })

  it('a message sent while it is being turned off starts nothing: stop resolves with no claude, and the message says it stopped', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const stopped = c.stop({ final: true })
    const late = c.send('late')
    await stopped
    await late
    expect(c.running).toBe(false)
    expect(c.busy).toBe(false)
    expect(pushed.at(-1)?.text).toBe('Regent was stopped before it could answer.')
  })

  it('turned back on while its turn-off stop still runs, a message sent then is answered by the next claude', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const stopped = c.stop({ final: true })
    c.reopen()
    const late = c.send('back on')
    await stopped
    await late
    await vi.waitFor(() => { expect(pushed.some((m) => m.role === 'assistant' && m.text === 'You said: back on')).toBe(true) }, CLAUDE_ANSWERS_MS)
    expect(pushed.some((m) => m.text === 'Regent was stopped before it could answer.')).toBe(false)
  })

  it('a message sent while it is being cleared neither brings back the old conversation nor starts a claude', async () => {
    const { chat: c, pushed, space } = chat(root())
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const cleared = c.clear()
    const late = c.send('late')
    await cleared
    await late
    expect(c.running).toBe(false)
    expect(space.claudeSessionId()).toBeNull()
    expect(c.history()).toEqual([])
  })

  it('once closed (quit, or the resident removed) a send starts no claude', async () => {
    const { chat: c, pushed } = chat(root())
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const closed = c.close()
    const during = c.send('during')
    await closed
    await during
    await c.send('after')
    expect(c.running).toBe(false)
    expect(pushed.filter((m) => m.text === 'Regent was stopped before it could answer.')).toHaveLength(2)
  })

  it('its claude killed from outside (as the memory killer does) calls onKilled for the service to restart it; its own stop does not', async () => {
    const isolation = unscopedIsolation()
    const killed: string[] = []
    const { chat: c, pushed } = chat(root(), { isolation: { isolation, residentId: 'regent' }, onKilled: (cause) => { killed.push(cause) } })
    await c.send('hello')
    await vi.waitFor(() => { expect(answered(pushed)?.text).toBe('You said: hello') }, CLAUDE_ANSWERS_MS)
    const pid = at(isolation.live(), 0).pid
    process.kill(pid, 'SIGKILL')
    await vi.waitFor(() => { expect(killed).toEqual(['outside']) }, CLAUDE_ANSWERS_MS)
    await c.send('again')
    await vi.waitFor(() => { expect(isolation.live()).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    await c.stop()
    expect(killed).toEqual(['outside'])
  })
})
