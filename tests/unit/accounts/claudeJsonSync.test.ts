import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type * as Fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const calls = vi.hoisted(() => [] as string[])
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>()
  return { ...actual, renameSync: (a: string, b: string) => { calls.push(a.endsWith('.tmp') ? 'rename-tmp' : 'rename'); actual.renameSync(a, b) } }
})

import { syncClaudeJson } from '../../../src/main/accounts/claudeJsonSync'
import { log } from '../../../src/main/log/logger'

let dir: string
let main: string
let account: string
const read = (f: string): Record<string, unknown> => JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>
const modeOf = (f: string): number => statSync(f).mode & 0o777
/** A login cut off half way, as a crash or a full disk leaves it. */
const TORN = '{"oauthAccount":{"emailAddress":"work@x","secret":"do-not-log"'
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-claudejson-'))
  main = join(dir, 'main.json')
  account = join(dir, 'account.json')
  calls.length = 0
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('syncClaudeJson', () => {
  it('copies mcpServers', () => {
    writeFileSync(main, JSON.stringify({ mcpServers: { a: { command: 'x' } } }))
    syncClaudeJson(main, account)
    expect(read(account).mcpServers).toEqual({ a: { command: 'x' } })
  })

  it('copies hasTrustDialogAccepted per project without touching other project keys', () => {
    writeFileSync(main, JSON.stringify({ projects: { '/p': { hasTrustDialogAccepted: true, extra: 1 }, '/q': { other: 2 } } }))
    writeFileSync(account, JSON.stringify({ projects: { '/p': { lastCost: 5 }, '/z': { keep: true } } }))
    syncClaudeJson(main, account)
    expect(read(account).projects).toEqual({ '/p': { lastCost: 5, hasTrustDialogAccepted: true }, '/z': { keep: true } })
  })

  it('leaves every other key', () => {
    writeFileSync(main, JSON.stringify({ oauthAccount: { emailAddress: 'main@x' }, mcpServers: {} }))
    writeFileSync(account, JSON.stringify({ oauthAccount: { emailAddress: 'work@x' }, numStartups: 3 }))
    syncClaudeJson(main, account)
    expect(read(account)).toMatchObject({ oauthAccount: { emailAddress: 'work@x' }, numStartups: 3 })
  })

  it('creates the account file when missing', () => {
    writeFileSync(main, JSON.stringify({ mcpServers: { a: 1 } }))
    expect(existsSync(account)).toBe(false)
    syncClaudeJson(main, account)
    expect(existsSync(account)).toBe(true)
  })

  it('writes atomically (temp + rename)', () => {
    writeFileSync(main, JSON.stringify({ mcpServers: { a: 1 } }))
    syncClaudeJson(main, account)
    expect(calls).toEqual(['rename-tmp'])
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it.each([['half written', TORN], ['empty', ''], ['not an object', '["do-not-log"]']])(
    'leaves an account file that is %s byte for byte, and says so without its content',
    (_, text) => {
      const warn = vi.spyOn(log, 'warn')
      writeFileSync(main, JSON.stringify({ mcpServers: { a: 1 }, projects: { '/p': { hasTrustDialogAccepted: true } } }))
      writeFileSync(account, text, { mode: 0o600 })
      expect(syncClaudeJson(main, account)).toBe(false)
      expect(readFileSync(account, 'utf8')).toBe(text)
      expect(modeOf(account)).toBe(0o600)
      expect(calls).toEqual([])
      expect(warn).toHaveBeenCalledOnce()
      expect(JSON.stringify(warn.mock.calls)).not.toContain('do-not-log')
    },
  )

  it('says nothing was copied when the main file cannot be parsed', () => {
    const warn = vi.spyOn(log, 'warn')
    writeFileSync(main, TORN)
    writeFileSync(account, JSON.stringify({ numStartups: 3 }))
    expect(syncClaudeJson(main, account)).toBe(false)
    expect(read(account)).toEqual({ numStartups: 3 })
    expect(calls).toEqual([])
    expect(JSON.stringify(warn.mock.calls)).not.toContain('do-not-log')
  })

  it('does not write an account file that already has what the main one shares', () => {
    writeFileSync(main, JSON.stringify({ mcpServers: { a: { command: 'x' } }, projects: { '/p': { hasTrustDialogAccepted: true } } }))
    const text = '{"projects":{"/p":{"hasTrustDialogAccepted":true,"lastCost":5}},"mcpServers":{"a":{"command":"x"}}}'
    writeFileSync(account, text)
    expect(syncClaudeJson(main, account)).toBe(true)
    expect(readFileSync(account, 'utf8')).toBe(text)
    expect(calls).toEqual([])
  })

  it('makes no account file when there is nothing to share', () => {
    writeFileSync(main, JSON.stringify({ numStartups: 1, projects: { '/q': { other: 2 } } }))
    expect(syncClaudeJson(main, account)).toBe(true)
    expect(existsSync(account)).toBe(false)
  })

  it('keeps an account file readable by its owner only', () => {
    writeFileSync(main, JSON.stringify({ mcpServers: { a: 1 } }))
    writeFileSync(account, JSON.stringify({ oauthAccount: { emailAddress: 'work@x' } }))
    chmodSync(account, 0o600)
    syncClaudeJson(main, account)
    expect(read(account).mcpServers).toEqual({ a: 1 })
    expect(modeOf(account)).toBe(0o600)
  })

  it('creates a new account file readable by its owner only', () => {
    writeFileSync(main, JSON.stringify({ mcpServers: { a: 1 } }))
    syncClaudeJson(main, account)
    expect(modeOf(account)).toBe(0o600)
  })
})
