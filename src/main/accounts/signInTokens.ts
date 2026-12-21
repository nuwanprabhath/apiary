import { isSignInToken } from '@shared/domain/accounts'
import { isRecord } from '@shared/guards'
import { errorMessage } from '@shared/errors'
import type { CodeCipher } from '../fs/codeCipher'
import { log } from '../log/logger'

export type { CodeCipher }

/** A sign-in token as `accounts.json` keeps it: sealed by the system keychain, with when it was given. */
export interface SealedSignIn { sealed: string; setAt: number }

export function parseSealedSignIn(v: unknown): SealedSignIn | undefined {
  return isRecord(v) && typeof v.sealed === 'string' && v.sealed !== '' && typeof v.setAt === 'number' && Number.isFinite(v.setAt)
    ? { sealed: v.sealed, setAt: v.setAt }
    : undefined
}

/**
 * The accounts' `claude setup-token` tokens, which every `claude` of the account gets as
 * `CLAUDE_CODE_OAUTH_TOKEN`, so an expired interactive login no longer stops it. Only the sealed form
 * is written; `unlock` opens them once at startup and they are held in main's memory, because a launch
 * asks for its environment synchronously and the keychain answers asynchronously. A token that cannot
 * be opened (sealed by another build, say) is skipped and logged: the account then signs in as before.
 */
export class SignInTokens {
  /** Each account's plain token by id. Invalidated by `remember` and `forget`, which `AccountService` calls on every change. */
  private readonly open = new Map<string, string>()

  /** The accounts whose token has not been read yet, so a launch can say so rather than go without it. */
  private readonly unread = new Set<string>()

  constructor(private readonly cipher: CodeCipher | null) {}

  /** Asks the keychain nothing when no token is stored. */
  async unlock(stored: Iterable<[id: string, sealed: SealedSignIn]>): Promise<void> {
    const tokens = [...stored]
    const { cipher } = this
    if (cipher === null || tokens.length === 0) return
    for (const [id] of tokens) this.unread.add(id)
    try {
      if (!(await cipher.ready()) || !(await cipher.available())) return
      for (const [id, { sealed }] of tokens) await this.openOne(cipher, id, sealed)
    } finally {
      this.unread.clear()
    }
  }

  private async openOne(cipher: CodeCipher, id: string, sealed: string): Promise<void> {
    try {
      const { text } = await cipher.decrypt(sealed)
      // Given a new token, or none, while this one was being read: that answer stands.
      if (this.unread.has(id)) this.open.set(id, text)
    } catch (e) {
      log.warn('accounts', `The sign-in token of account ${id} could not be opened, so it signs in as before: ${errorMessage(e)}`)
    }
  }

  /** Whether the account has a token that has not been read yet. */
  isUnread(id: string): boolean { return this.unread.has(id) }

  async seal(token: string, now: number): Promise<SealedSignIn> {
    if (!isSignInToken(token)) throw new Error('That is not a sign-in token: run `claude setup-token` and paste the line starting sk-ant-oat.')
    if (this.cipher === null || !(await this.cipher.available())) {
      throw new Error('The system keychain is not available, so the token cannot be stored safely.')
    }
    return { sealed: await this.cipher.encrypt(token), setAt: now }
  }

  remember(id: string, token: string): void {
    this.unread.delete(id)
    this.open.set(id, token)
  }

  forget(id: string): void {
    this.unread.delete(id)
    this.open.delete(id)
  }

  envFor(id: string): Record<string, string> {
    const token = this.open.get(id)
    return token === undefined ? {} : { CLAUDE_CODE_OAUTH_TOKEN: token }
  }
}
