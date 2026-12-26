import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { composerIsEmpty, sanitizeTitle, renameInClaude, renameTerminalInClaude, type RenameDeps } from '../../src/main/claude/claudeRename'
import { log } from '../../src/main/log/logger'
import { renderScreen } from '../../src/main/pty/screen'
import type { PtySessionInfo } from '@shared/api'
import { capabilitiesOf } from '@shared/providers'

/**
 * Typing `/rename` into a user's terminal is only acceptable when it cannot disturb anything. The
 * screens below are real recordings of Claude (tests/fixtures/activity), rendered the way the app
 * renders them — not composer lines typed out by hand.
 */
const fixture = (name: string): Promise<string> =>
  renderScreen(readFileSync(join(__dirname, '../fixtures/activity', `${name}.txt`), 'utf8'))

describe('composerIsEmpty', () => {
  it('is true for an idle Claude with nothing typed', async () => {
    expect(composerIsEmpty(await fixture('idle-after-answer'))).toBe(true)
    expect(composerIsEmpty(await fixture('startup-idle'))).toBe(true)
  })

  it('is false while a permission or question prompt is open', async () => {
    expect(composerIsEmpty(await fixture('permission-prompt'))).toBe(false)
    expect(composerIsEmpty(await fixture('question-prompt'))).toBe(false)
    expect(composerIsEmpty(await fixture('trust-prompt'))).toBe(false)
  })

  it('is false when the user has started typing a message', async () => {
    const idle = await fixture('idle-after-answer')
    // `\s`, not a space: Claude draws the composer as `❯` and a non-breaking space.
    const typing = idle.replace(/^❯\s*$/m, '❯ half a thought about the')
    expect(typing).not.toBe(idle)
    expect(composerIsEmpty(typing)).toBe(false)
  })

  it('is false for a screen with no composer at all, such as a plain shell', () => {
    expect(composerIsEmpty('$ ls\nREADME.md\n$ ')).toBe(false)
  })
})

describe('sanitizeTitle', () => {
  it('keeps it to one line, since a newline typed into Claude would submit early', () => {
    expect(sanitizeTitle('fork: #2 Datetime\nissue\u001b[31m')).toBe('fork: #2 Datetime issue [31m')
  })
})

describe('renameInClaude', () => {
  const info = (over: Partial<PtySessionInfo> = {}): PtySessionInfo =>
    ({ sessionId: 's1', name: 'reri-12', nameIsUser: false, status: 'idle', ...over })

  it.each(['idle', 'shell'] as const)('waits for Claude to be at its prompt (%s), then types /rename and Enter', async (atPrompt) => {
    const idleScreen = await fixture('idle-after-answer')
    let status: PtySessionInfo['status'] = 'busy'
    const written: string[] = []
    let polls = 0
    const outcome = await renameInClaude({
      sessions: () => ({ 'new:a': info({ status }) }),
      screen: () => idleScreen,
      write: (_id, d) => { written.push(d) },
      isAlive: () => true, providerOf: () => 'claude', capabilities: capabilitiesOf,
      sleep: async () => { polls += 1; if (polls === 3) status = atPrompt },
    }, 's1', 'fork: Parent', 10_000, 10)
    expect(outcome).toBe('renamed')
    expect(written).toEqual(['/rename fork: Parent', '\r'])
  })

  it('never types into a prompt, and gives up rather than wait forever', async () => {
    const promptScreen = await fixture('permission-prompt')
    const written: string[] = []
    const outcome = await renameInClaude({
      sessions: () => ({ p: info() }),
      screen: () => promptScreen,
      write: (_id, d) => { written.push(d) },
      isAlive: () => true, providerOf: () => 'claude', capabilities: capabilitiesOf,
      sleep: async () => {},
    }, 's1', 'New name', 50, 10)
    expect(outcome).toBe('never-idle')
    expect(written).toEqual([])
  })

  it('does nothing for a session with no terminal running', async () => {
    const outcome = await renameInClaude({
      sessions: () => ({ p: info({ sessionId: 'other' }) }),
      screen: () => '', write: () => { throw new Error('must not type') }, isAlive: () => true, providerOf: () => 'claude', capabilities: capabilitiesOf,
    }, 's1', 'New name')
    expect(outcome).toBe('not-running')
  })
})

describe('renameTerminalInClaude', () => {
  // A fork nobody has typed in yet: Claude reports the session it is on, but has written no
  // transcript, so Apiary has no session id for the tab — only its pty. Measured on a real Haiku
  // fork: `/rename` is what makes Claude write that transcript.
  const forkPty = { 'new:4c870d2d': { sessionId: 'cd17fdeb', name: 'paratoo-main-e3', nameIsUser: false, status: 'idle' as const } }

  it('renames whatever session the terminal is on, named by its pty', async () => {
    const idleScreen = await fixture('idle-after-answer')
    const written: Array<[string, string]> = []
    const outcome = await renameTerminalInClaude({
      sessions: () => forkPty,
      screen: () => idleScreen,
      write: (id, d) => { written.push([id, d]) },
      isAlive: () => true, providerOf: () => 'claude', capabilities: capabilitiesOf,
      sleep: async () => {},
    }, 'new:4c870d2d', 'paratoo allure setup stage fixes', 50, 10)
    expect(outcome).toBe('renamed')
    expect(written).toEqual([['new:4c870d2d', '/rename paratoo allure setup stage fixes'], ['new:4c870d2d', '\r']])
  })

  it('does nothing for a terminal Claude has reported no session for', async () => {
    const outcome = await renameTerminalInClaude({
      sessions: () => ({}),
      screen: () => '', write: () => { throw new Error('must not type') }, isAlive: () => true, providerOf: () => 'claude', capabilities: capabilitiesOf,
    }, 'new:unknown', 'Name')
    expect(outcome).toBe('not-running')
  })
})

describe('a terminal of a provider that cannot be renamed', () => {
  const deps = (written: string[]): RenameDeps => ({
    sessions: () => ({ 'new:a': { sessionId: 's1', name: 'n', nameIsUser: false, status: 'idle' } }),
    providerOf: () => 'antigravity', capabilities: capabilitiesOf,
    screen: () => `${'─'.repeat(20)}\n❯ `,
    write: (_id, data) => { written.push(data) },
    isAlive: () => true,
    sleep: async () => {},
  })

  it('refuses in a plain sentence and types nothing, by session and by terminal', async () => {
    const logged = vi.spyOn(log, 'info')
    const written: string[] = []
    expect(await renameInClaude(deps(written), 's1', 'New name')).toBe('unsupported')
    expect(await renameTerminalInClaude(deps(written), 'new:a', 'New name')).toBe('unsupported')
    expect(written).toEqual([])
    expect(logged).toHaveBeenCalledWith('rename', 'Antigravity cannot be renamed from Apiary', { ptyId: 'new:a' })
  })
})
