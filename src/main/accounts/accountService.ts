import { join } from 'node:path'
import { isRecord } from '@shared/guards'
import {
  MAIN_ACCOUNT_ID, accountSlug, isAccountId, isAccountLabel, signInInfo, type AccountId, type AccountInfo, type AccountsState,
} from '@shared/domain/accounts'
import { asAccountId, type SessionId } from '@shared/domain/ids'
import type { ExecFn } from '../exec/run'
import { JsonStore } from '../fs/jsonStore'
import { fireAndForget } from '../log/fireAndForget'
import { ensureAccountLinks, removeAccountFolder } from './accountFolder'
import { claudeJsonStamp, readOauthEmail, syncClaudeJson } from './claudeJsonSync'
import { parseSealedSignIn, type SealedSignIn, type SignInTokens } from './signInTokens'

export interface AccountsFile {
  version: 1
  accounts: Array<{ id: string; label: string; signIn?: SealedSignIn }>
  defaultId: string
  /** The main account's name when the user renamed it; absent means "Main". */
  mainLabel?: string
  mainSignIn?: SealedSignIn
}

const MAIN_LABEL = 'Main'

export interface AccountServiceDeps {
  mainRoot: string
  /** `<userData>/accounts`: one folder per added account. */
  accountsDir: string
  homeDir: string
  store: JsonStore<AccountsFile>
  sessions: { get(id: SessionId): string | null; set(id: SessionId, accountId: AccountId): void }
  exec: ExecFn
  platform: NodeJS.Platform
  signIn: SignInTokens
  now?: () => number
}

/** What the launchers (terminals, chats, one-shot calls) need of the accounts. */
export type LaunchAccounts = Pick<AccountService, 'launchEnv' | 'accountOf' | 'setAccountOf' | 'defaultId'>

/** Claude is not started without its token: it would run under whatever login the folder has, or none. */
const SIGN_IN_UNREAD = 'Apiary has not been able to read this account\'s Claude sign-in from the keyring yet. Try again in a moment. If the keyring of the machine Apiary runs on is locked, run `apiary --background` in a terminal there to unlock it.'

/** The `accounts.json` store, built the same way by the app and by tests. */
export function createAccountsStore(file: string): JsonStore<AccountsFile> {
  return new JsonStore<AccountsFile>({
    file, version: 1, parse: parseAccountsFile,
    fallback: () => ({ version: 1, accounts: [], defaultId: MAIN_ACCOUNT_ID }),
  })
}

/** Parse for the `accounts.json` store: total, drops anything malformed. */
export function parseAccountsFile(raw: unknown): AccountsFile {
  const out: AccountsFile = { version: 1, accounts: [], defaultId: MAIN_ACCOUNT_ID }
  if (!isRecord(raw)) return out
  if (Array.isArray(raw.accounts)) {
    for (const a of raw.accounts as unknown[]) {
      // The id names a folder that removing the account deletes, so only a slug is kept: a hand-edited
      // `../x` would otherwise point that delete outside `accounts/`.
      if (isRecord(a) && isAccountId(a.id) && typeof a.label === 'string' && a.id !== MAIN_ACCOUNT_ID
        && !out.accounts.some((x) => x.id === a.id)) {
        const signIn = parseSealedSignIn(a.signIn)
        out.accounts.push({ id: a.id, label: a.label, ...(signIn === undefined ? {} : { signIn }) })
      }
    }
  }
  if (isAccountLabel(raw.mainLabel)) out.mainLabel = raw.mainLabel.trim()
  const mainSignIn = parseSealedSignIn(raw.mainSignIn)
  if (mainSignIn !== undefined) out.mainSignIn = mainSignIn
  if (typeof raw.defaultId === 'string' && (raw.defaultId === MAIN_ACCOUNT_ID || out.accounts.some((a) => a.id === raw.defaultId))) {
    out.defaultId = raw.defaultId
  }
  return out
}

/**
 * The accounts Claude Code can run under: the main config root Apiary already resolves, plus any
 * folders the user added, each linked to the main root for history and settings. Only the list and
 * the default live in `accounts.json`; the email is read from the folder's `.claude.json` each
 * time and never stored.
 */
export class AccountService {
  private file: AccountsFile
  private readonly listeners = new Set<() => void>()
  /** Each `.claude.json`'s email by path. Invalidated by the file's stamp (mtime and size), checked on every read. */
  private readonly emailCache = new Map<string, { stamp: string | null; email: string | null }>()
  /** The emails as last announced, so a login or logout made in a terminal is announced once. */
  private announcedLogins = ''

  constructor(private readonly deps: AccountServiceDeps) {
    this.file = deps.store.load()
  }

  list(): AccountsState {
    const signIn = (sealed: SealedSignIn | undefined): AccountInfo['signIn'] => (sealed === undefined ? null : signInInfo(sealed.setAt))
    const added = this.file.accounts.map((a): AccountInfo => ({
      id: asAccountId(a.id), label: a.label, email: this.emailIn(this.folderOf(a.id)), isMain: false, signIn: signIn(a.signIn),
    }))
    const main: AccountInfo = {
      id: MAIN_ACCOUNT_ID, label: this.file.mainLabel ?? MAIN_LABEL, email: this.emailIn(null), isMain: true, signIn: signIn(this.file.mainSignIn),
    }
    return { accounts: [main, ...added], defaultId: this.defaultId() }
  }

  add(label: string): AccountId {
    const id = asAccountId(accountSlug(label, new Set(this.file.accounts.map((a) => a.id))))
    ensureAccountLinks(this.folderOf(id), this.deps.mainRoot)
    this.update({ ...this.file, accounts: [...this.file.accounts, { id, label: label.trim() }] })
    return id
  }

  /** Renames any account, main included; the id (and so its folder) stays. */
  rename(id: AccountId, label: string): void {
    const name = label.trim()
    if (id === MAIN_ACCOUNT_ID) { this.update({ ...this.file, mainLabel: name }); return }
    if (!this.file.accounts.some((a) => a.id === id)) throw new Error(`Unknown account ${id}`)
    this.update({ ...this.file, accounts: this.file.accounts.map((a) => (a.id === id ? { ...a, label: name } : a)) })
  }

  remove(id: AccountId): void {
    if (id === MAIN_ACCOUNT_ID) throw new Error('The main account cannot be removed')
    if (!this.file.accounts.some((a) => a.id === id)) return
    const folder = this.folderOf(id)
    this.deps.signIn.forget(id)
    this.update({
      ...this.file,
      accounts: this.file.accounts.filter((a) => a.id !== id),
      defaultId: this.file.defaultId === id ? MAIN_ACCOUNT_ID : this.file.defaultId,
    })
    fireAndForget(removeAccountFolder(folder, { exec: this.deps.exec, platform: this.deps.platform }), 'accounts')
  }

  setDefault(id: AccountId): void {
    if (id !== MAIN_ACCOUNT_ID && !this.file.accounts.some((a) => a.id === id)) throw new Error(`Unknown account ${id}`)
    this.update({ ...this.file, defaultId: id })
  }

  defaultId(): AccountId {
    return asAccountId(this.file.defaultId)
  }

  /** An id that is unknown, removed or absent resolves to the default account. */
  resolve(id: AccountId | null | undefined): AccountId {
    if (id === MAIN_ACCOUNT_ID) return id
    return id !== null && id !== undefined && this.file.accounts.some((a) => a.id === id) ? id : this.defaultId()
  }

  configRootFor(id: AccountId): string {
    return this.resolve(id) === MAIN_ACCOUNT_ID ? this.deps.mainRoot : this.folderOf(this.resolve(id))
  }

  /**
   * The environment a `claude` for this account runs under: none for main, so it is today's, and
   * `CLAUDE_CODE_OAUTH_TOKEN` when the account has a sign-in token.
   */
  envFor(id: AccountId): Record<string, string> {
    const resolved = this.resolve(id)
    const folder: Record<string, string> = resolved === MAIN_ACCOUNT_ID ? {} : { CLAUDE_CONFIG_DIR: this.folderOf(resolved) }
    return { ...folder, ...this.deps.signIn.envFor(resolved) }
  }

  /** Opens every stored sign-in token, once at startup; until then the accounts sign in as before. */
  async unlockSignIns(): Promise<void> {
    const stored: Array<[string, SealedSignIn]> = this.file.accounts.flatMap((a) => (a.signIn === undefined ? [] : [[a.id, a.signIn] as [string, SealedSignIn]]))
    if (this.file.mainSignIn !== undefined) stored.push([MAIN_ACCOUNT_ID, this.file.mainSignIn])
    await this.deps.signIn.unlock(stored)
  }

  /** Gives the account a `claude setup-token` token (sealed before it is written), or takes it away with null. */
  async setSignIn(id: AccountId, token: string | null): Promise<void> {
    if (id !== MAIN_ACCOUNT_ID && !this.file.accounts.some((a) => a.id === id)) throw new Error(`Unknown account ${id}`)
    const sealed = token === null ? undefined : await this.deps.signIn.seal(token, (this.deps.now ?? Date.now)())
    if (token === null) this.deps.signIn.forget(id)
    else this.deps.signIn.remember(id, token)
    const withSignIn = <T extends object>(o: T, key: 'signIn' | 'mainSignIn'): T => {
      const { [key]: _old, ...rest } = o as T & Record<typeof key, unknown>
      return (sealed === undefined ? rest : { ...rest, [key]: sealed }) as T
    }
    this.update(id === MAIN_ACCOUNT_ID
      ? withSignIn(this.file, 'mainSignIn')
      : { ...this.file, accounts: this.file.accounts.map((a) => (a.id === id ? withSignIn(a, 'signIn') : a)) })
  }

  /** What every launcher asks: `prepareLaunch`, then `envFor`, so no `claude` starts in a half-made account. Throws while the account's token waits for the keyring. */
  launchEnv(id: AccountId): Record<string, string> {
    if (this.deps.signIn.isUnread(this.resolve(id))) throw new Error(SIGN_IN_UNREAD)
    this.prepareLaunch(id)
    return this.envFor(id)
  }

  /** For a `claude` that belongs to no session (a theme, a pet): the default account's. */
  defaultEnv(): Record<string, string> {
    return this.launchEnv(this.defaultId())
  }

  /**
   * What signing the default account in again needs (residents run under it): its name, whether a
   * sign-in token stands in for the login (a new login then changes nothing), and the environment
   * `claude auth login` runs under, without the token, which would make claude skip the login.
   */
  loginTarget(): { label: string; token: boolean; env: Record<string, string> } {
    const id = this.defaultId()
    const { CLAUDE_CODE_OAUTH_TOKEN: token, ...env } = this.launchEnv(id)
    const label = this.list().accounts.find((a) => a.id === id)?.label ?? MAIN_LABEL
    return { label, token: token !== undefined, env }
  }

  /** Before launching under an account: its links are in place and it shares the main MCP servers and trust. */
  prepareLaunch(id: AccountId): void {
    const resolved = this.resolve(id)
    if (resolved === MAIN_ACCOUNT_ID) return
    const folder = this.folderOf(resolved)
    ensureAccountLinks(folder, this.deps.mainRoot)
    syncClaudeJson(this.claudeJsonIn(null), this.claudeJsonIn(folder))
  }

  accountOf(sessionId: SessionId): AccountId {
    const stored = this.deps.sessions.get(sessionId)
    return this.resolve(stored === null ? null : asAccountId(stored))
  }

  setAccountOf(sessionId: SessionId, id: AccountId): void {
    this.deps.sessions.set(sessionId, id)
  }

  /**
   * A login happens inside a `claude` terminal (`/login`), where Apiary sees nothing but the file
   * Claude rewrites. This compares every account's email with the last announced ones and tells the
   * listeners when one changed: an added account that just logged in, or a global `cswap` switch
   * of the main one. Only a file whose stamp moved is read again.
   */
  checkLogins(): void {
    const now = this.loginsSignature()
    if (now === this.announcedLogins) return
    this.announcedLogins = now
    for (const fn of this.listeners) fn()
  }

  /** `checkLogins` every `intervalMs` until the returned function is called. */
  startLoginChecks(intervalMs = 5000): () => void {
    this.announcedLogins = this.loginsSignature()
    const timer = setInterval(() => { this.checkLogins() }, intervalMs)
    timer.unref()
    return () => { clearInterval(timer) }
  }

  onChanged(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private update(next: AccountsFile): void {
    this.deps.store.save(next)
    this.file = next
    this.announcedLogins = this.loginsSignature()
    for (const fn of this.listeners) fn()
  }

  private loginsSignature(): string {
    return JSON.stringify(this.list().accounts.map((a) => [a.id, a.email]))
  }

  private folderOf(id: string): string {
    if (!isAccountId(id)) throw new Error(`Not an account id: ${id}`)
    return join(this.deps.accountsDir, id)
  }

  /** The main account's `.claude.json` sits in the home folder when the root is `~/.claude`. */
  private claudeJsonIn(folder: string | null): string {
    if (folder !== null) return join(folder, '.claude.json')
    const { mainRoot, homeDir } = this.deps
    return mainRoot === join(homeDir, '.claude') ? join(homeDir, '.claude.json') : join(mainRoot, '.claude.json')
  }

  private emailIn(folder: string | null): string | null {
    const file = this.claudeJsonIn(folder)
    const stamp = claudeJsonStamp(file)
    const cached = this.emailCache.get(file)
    if (cached !== undefined && cached.stamp === stamp) return cached.email
    const email = stamp === null ? null : readOauthEmail(file)
    this.emailCache.set(file, { stamp, email })
    return email
  }
}
