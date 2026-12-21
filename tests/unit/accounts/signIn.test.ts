import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAIN_ACCOUNT_ID, signInDaysLeft, signInInfo } from '@shared/domain/accounts'
import { createAccountsStore, AccountService } from '../../../src/main/accounts/accountService'
import { SignInTokens } from '../../../src/main/accounts/signInTokens'
import type { CodeCipher } from '../../../src/main/fs/codeCipher'
import { memoryCipher } from '../../fixtures/memoryCipher'

const TOKEN = 'sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789_-AB'
const OTHER = 'sk-ant-oat01-zyxwvutsrqponmlkjihgfedcba9876543210_-ZZ'
const NOW = Date.UTC(2026, 11, 14)
const DAY = 24 * 60 * 60 * 1000

let dir: string
let mainRoot: string

function make(cipher: CodeCipher | null = memoryCipher()): AccountService {
  return new AccountService({
    mainRoot, accountsDir: join(dir, 'accounts'), homeDir: join(dir, 'home'),
    store: createAccountsStore(join(dir, 'accounts.json')),
    sessions: { get: () => null, set: () => undefined },
    exec: vi.fn().mockResolvedValue('') as never, platform: 'linux',
    signIn: new SignInTokens(cipher), now: () => NOW,
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-signin-'))
  mainRoot = join(dir, 'home', '.claude')
  mkdirSync(mainRoot, { recursive: true })
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('sign-in tokens behind a locked keyring', () => {
  /** A keyring that is locked until `open()`. */
  function lockedCipher() {
    let open: (ready: boolean) => void = () => undefined
    const opened = new Promise<boolean>((resolve) => { open = resolve })
    return { cipher: { ...memoryCipher(), ready: () => opened }, open }
  }

  it('starts no claude without its token, and passes it on once the keyring is unlocked', async () => {
    await make().setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    const { cipher, open } = lockedCipher()
    const s = make(cipher)
    const other = s.add('No token')
    const unlocking = s.unlockSignIns()
    expect(() => s.launchEnv(MAIN_ACCOUNT_ID)).toThrow('apiary --background')
    expect(s.launchEnv(other)).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
    open(true)
    await unlocking
    expect(s.launchEnv(MAIN_ACCOUNT_ID)).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN })
  })

  it('keeps a token given, or taken away, while the old one waits', async () => {
    const first = make()
    const work = first.add('Work')
    await first.setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    await first.setSignIn(work, TOKEN)
    const { cipher, open } = lockedCipher()
    const s = make(cipher)
    const unlocking = s.unlockSignIns()
    await s.setSignIn(MAIN_ACCOUNT_ID, OTHER)
    await s.setSignIn(work, null)
    open(true)
    await unlocking
    expect(s.launchEnv(MAIN_ACCOUNT_ID)).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: OTHER })
    expect(s.launchEnv(work)).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
  })

  it('does not ask the keyring at all when no token is stored', async () => {
    const ready = vi.fn(() => new Promise<boolean>(() => undefined))
    await make({ ...memoryCipher(), ready }).unlockSignIns()
    expect(ready).not.toHaveBeenCalled()
  })
})

describe('sign-in tokens', () => {
  it("every claude of the account gets the token, and an added account keeps its own config folder", async () => {
    const s = make()
    const work = s.add('Work')
    await s.setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    await s.setSignIn(work, OTHER)
    expect(s.launchEnv(MAIN_ACCOUNT_ID)).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN })
    expect(s.launchEnv(work)).toEqual({ CLAUDE_CONFIG_DIR: join(dir, 'accounts', work), CLAUDE_CODE_OAUTH_TOKEN: OTHER })
  })

  it("a sign-in from Slack is for the default account, run without its token, and says when a token stands in", async () => {
    const s = make()
    const work = s.add('Work')
    s.setDefault(work)
    expect(s.loginTarget()).toEqual({ label: 'Work', token: false, env: { CLAUDE_CONFIG_DIR: join(dir, 'accounts', work) } })
    await s.setSignIn(work, OTHER)
    expect(s.loginTarget()).toEqual({ label: 'Work', token: true, env: { CLAUDE_CONFIG_DIR: join(dir, 'accounts', work) } })
  })

  it('writes only the sealed token, and the list says when it was set and stops working, never the token', async () => {
    const s = make()
    await s.setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    const file = readFileSync(join(dir, 'accounts.json'), 'utf8')
    expect(file).not.toContain(TOKEN)
    expect(file).toContain('enc:')
    const main = s.list().accounts[0]
    expect(main?.signIn).toEqual(signInInfo(NOW))
    expect(JSON.stringify(s.list())).not.toContain(TOKEN)
  })

  it('a restarted Apiary has no token until it unlocks them, then every account has its own', async () => {
    const first = make()
    const work = first.add('Work')
    await first.setSignIn(work, OTHER)
    await first.setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    const next = make()
    expect(next.envFor(MAIN_ACCOUNT_ID)).toEqual({})
    await next.unlockSignIns()
    expect(next.envFor(MAIN_ACCOUNT_ID)).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN })
    expect(next.envFor(work).CLAUDE_CODE_OAUTH_TOKEN).toBe(OTHER)
  })

  it('a token the keychain cannot open is skipped, so the account signs in as before', async () => {
    await make().setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    const broken: CodeCipher = { ...memoryCipher(), decrypt: () => Promise.reject(new Error('other build')) }
    const next = make(broken)
    await next.unlockSignIns()
    expect(next.envFor(MAIN_ACCOUNT_ID)).toEqual({})
    expect(next.list().accounts[0]?.signIn).toEqual(signInInfo(NOW))
  })

  it('removing the token, or the account, stops passing it on', async () => {
    const s = make()
    const work = s.add('Work')
    await s.setSignIn(work, OTHER)
    await s.setSignIn(MAIN_ACCOUNT_ID, TOKEN)
    await s.setSignIn(MAIN_ACCOUNT_ID, null)
    expect(s.envFor(MAIN_ACCOUNT_ID)).toEqual({})
    expect(s.list().accounts[0]?.signIn).toBeNull()
    s.remove(work)
    expect(s.envFor(work)).toEqual({})
    expect(readFileSync(join(dir, 'accounts.json'), 'utf8')).not.toContain('enc:')
  })

  it('refuses what is not a setup-token token, and any token when the keychain is missing', async () => {
    await expect(make().setSignIn(MAIN_ACCOUNT_ID, 'sk-ant-api03-not-a-sign-in-token-at-all')).rejects.toThrow(/setup-token/)
    await expect(make().setSignIn(MAIN_ACCOUNT_ID, `${TOKEN}\nexport X=1`)).rejects.toThrow(/setup-token/)
    await expect(make(memoryCipher({ available: false })).setSignIn(MAIN_ACCOUNT_ID, TOKEN)).rejects.toThrow(/keychain/)
    await expect(make(null).setSignIn(MAIN_ACCOUNT_ID, TOKEN)).rejects.toThrow(/keychain/)
    await expect(make().setSignIn(MAIN_ACCOUNT_ID.replace('main', 'ghost') as typeof MAIN_ACCOUNT_ID, TOKEN)).rejects.toThrow(/Unknown/)
  })

  it('warns from two weeks before the year is up, counting whole days', () => {
    const info = signInInfo(NOW)
    expect(signInDaysLeft(info, NOW + 350 * DAY)).toBeNull()
    expect(signInDaysLeft(info, NOW + 351 * DAY)).toBe(14)
    expect(signInDaysLeft(info, NOW + 364.5 * DAY)).toBe(1)
    expect(signInDaysLeft(info, NOW + 400 * DAY)).toBe(0)
  })
})
