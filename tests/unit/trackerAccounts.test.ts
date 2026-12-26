import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asAccountId, asSessionId, type AccountId, type SessionId } from '@shared/domain/ids'
import type { PtySessionInfo } from '@shared/api'
import { otherProviderSessions, ptysOnSession, rememberAccounts, trackedProcesses } from '../../src/main/claude/trackerAccounts'

const WORK = asAccountId('work')
const OLD = '11111111-1111-4111-8111-111111111111'
const CLEARED = '22222222-2222-4222-8222-222222222222'

function info(sessionId: string): PtySessionInfo {
  return { sessionId, name: null, nameIsUser: false, status: 'idle' }
}

describe('rememberAccounts', () => {
  it('records the account of a terminal whose /clear moved it to a new session', () => {
    const recorded = new Map<SessionId, AccountId>()
    const pty = { accountOf: (id: string) => (id === OLD ? WORK : null) }
    rememberAccounts({ [OLD]: info(CLEARED) }, pty, {
      configRootFor: () => '/root', setAccountOf: (id, a) => { recorded.set(id, a) },
    })
    expect(recorded.get(asSessionId(CLEARED))).toBe(WORK)
  })

  it('records a pending pty’s new session under the account it was started in', () => {
    const recorded = new Map<SessionId, AccountId>()
    const pending = `new:${OLD}`
    const pty = { accountOf: (id: string) => (id === pending ? WORK : null) }
    rememberAccounts({ [pending]: info(CLEARED) }, pty, {
      configRootFor: () => '/root', setAccountOf: (id, a) => { recorded.set(id, a) },
    })
    expect(recorded.get(asSessionId(CLEARED))).toBe(WORK)
  })
})

describe('terminals of other providers', () => {
  const running = new Map([['new:cc', { pid: 1, accountId: null }], ['new:ag', { pid: 2, accountId: null }], ['new:lost', { pid: 3, accountId: null }]])
  const pty = {
    tuiProcesses: () => running,
    providerOf: (id: string) => (id === 'new:cc' ? 'claude' as const : 'antigravity' as const),
    screen: () => '',
    lastOutputAt: () => 0,
  }
  const accounts = { configRootFor: () => '/root', setAccountOf: () => {} }

  it('are not looked for in Claude’s pid files', () => {
    expect([...trackedProcesses(pty, '/main', accounts).keys()]).toEqual(['new:cc'])
  })

  it('are on the conversation their provider or Apiary says, once it is known', () => {
    const sessions = otherProviderSessions(pty, {
      sessionOf: () => null,
      matched: (id) => (id === 'new:ag' ? asSessionId(CLEARED) : null),
    })
    expect(sessions).toEqual({ 'new:ag': info(CLEARED) })
    expect(otherProviderSessions(pty, { sessionOf: (_provider, p) => (p.ptyId === 'new:lost' ? info(OLD) : null), matched: () => null }))
      .toEqual({ 'new:lost': info(OLD) })
  })
})

describe('ptysOnSession', () => {
  it('finds a new session’s terminal, keyed new:…, by the session its pid file names', () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-pty-on-'))
    try {
      mkdirSync(join(root, 'sessions'))
      writeFileSync(join(root, 'sessions', '101.json'), JSON.stringify({ pid: 101, sessionId: CLEARED }))
      writeFileSync(join(root, 'sessions', '202.json'), JSON.stringify({ pid: 202, sessionId: OLD }))
      const pty = { tuiProcesses: () => new Map([[`new:${OLD}`, { pid: 101, accountId: null }], [OLD, { pid: 202, accountId: null }]]) }
      const accounts = { configRootFor: () => root, setAccountOf: () => {} }
      expect(ptysOnSession(pty, root, accounts, CLEARED)).toEqual([`new:${OLD}`])
      expect(ptysOnSession(pty, root, accounts, OLD)).toEqual([OLD])
      expect(ptysOnSession(pty, root, accounts, '33333333-3333-4333-8333-333333333333')).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
