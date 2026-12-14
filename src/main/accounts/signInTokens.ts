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

  constructor(private readonly cipher: CodeCipher | null) {}

  async unlock(stored: Iterable<[id: string, sealed: SealedSignIn]>): Promise<void> {
    if (this.cipher === null || !(await this.cipher.available())) return
    for (const [id, { sealed }] of stored) {
      try {
        this.open.set(id, (await this.cipher.decrypt(sealed)).text)
      } catch (e) {
        log.warn('accounts', `The sign-in token of account ${id} could not be opened, so it signs in as before: ${errorMessage(e)}`)
      }
    }
  }

  async seal(token: string, now: number): Promise<SealedSignIn> {
    if (!isSignInToken(token)) throw new Error('That is not a sign-in token: run `claude setup-token` and paste the line starting sk-ant-oat.')
    if (this.cipher === null || !(await this.cipher.available())) {
      throw new Error('The system keychain is not available, so the token cannot be stored safely.')
    }
    return { sealed: await this.cipher.encrypt(token), setAt: now }
  }

  remember(id: string, token: string): void { this.open.set(id, token) }

  forget(id: string): void { this.open.delete(id) }

  envFor(id: string): Record<string, string> {
    const token = this.open.get(id)
    return token === undefined ? {} : { CLAUDE_CODE_OAUTH_TOKEN: token }
  }
}
